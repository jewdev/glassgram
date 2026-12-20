import type { KnownUser } from '../../shared/relay';
import type { ResolvedPost } from '../../shared/types';
import { linksExpireAt, normalizeMedia, type ApiMedia } from './media';
import { bridge, bridgeSafe, onPage } from './bridge';
import { randomPageId, restHeaders } from './headers';
import { isChallengeUrl, isRateLimited } from './rate-limit';
import { shortcodeToPk } from './shortcode';
import { extractStoryExtras } from './story-extras';
import { profileIdFromHtml, profilePicFromHtml } from './profile-page';

// Calls that pass `offline` only use what Instagram's page already loaded: things that run on their
// own (hover, badges) never send a request Instagram's client wouldn't have sent. Clicks may.

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public rateLimited = false,
  ) {
    super(message);
  }
}

const pageId = randomPageId();
/** Instagram's current X-ASBD-ID, once the page script has seen it in one of Instagram's requests. */
let asbd: string | undefined;
onPage('asbd', (m) => (asbd = m.value));

/** Content scripts share the page's storage, but Instagram can't see us read it. */
function stored(area: () => Storage, key: string): string | null {
  try {
    return area().getItem(key);
  } catch {
    return null;
  }
}

function cookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function myUserId(): string | undefined {
  return cookie('ds_user_id');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function jitter(minS: number, maxS: number): Promise<void> {
  const lo = Math.max(0, Math.min(minS, maxS));
  const hi = Math.max(minS, maxS);
  return sleep((lo + Math.random() * (hi - lo)) * 1000);
}

// ---------- rate-limit cooldown ----------
// When Instagram signals a rate limit we stop calling it entirely for a while instead of retrying.
// Shared across tabs and reloads through extension storage.
const COOLDOWN_KEY = 'ige.rateLimitedUntil';
const COOLDOWN_MS = 30 * 60 * 1000;
const RATE_LIMIT_MSG = 'Instagram is rate-limiting requests. Glassgram paused its own requests for 30 minutes.';
let cooldownUntil = 0;
const cooldownLoaded = chrome.storage.local
  .get(COOLDOWN_KEY)
  .then((r) => (cooldownUntil = Math.max(cooldownUntil, Number(r[COOLDOWN_KEY]) || 0)))
  .catch(() => 0);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && COOLDOWN_KEY in changes) cooldownUntil = Number(changes[COOLDOWN_KEY].newValue) || 0;
});

/** Stops Glassgram's requests to Instagram for `ms` (30 min by default), across tabs and reloads. */
export function startCooldown(ms = COOLDOWN_MS) {
  cooldownUntil = Math.max(cooldownUntil, Date.now() + ms);
  chrome.storage.local.set({ [COOLDOWN_KEY]: cooldownUntil }).catch(() => {});
}

/** Milliseconds left in the rate-limit cooldown; 0 when none is active. */
export async function cooldownLeft(): Promise<number> {
  await cooldownLoaded;
  return Math.max(0, cooldownUntil - Date.now());
}

/** Throws while a rate-limit cooldown is active, without touching the network. */
async function assertNotCoolingDown() {
  await cooldownLoaded;
  if (Date.now() < cooldownUntil) {
    const mins = Math.ceil((cooldownUntil - Date.now()) / 60000);
    throw new ApiError(`Instagram rate-limited Glassgram recently. Its requests are paused for ${mins} more min.`, 429, true);
  }
}

/**
 * Same-origin GET against instagram.com — session cookies are sent automatically.
 * With `ownRetry`, a rate limit is only reported: the caller retries and starts the cooldown itself.
 */
export async function igGet<T>(path: string, opts: { ownRetry?: boolean } = {}): Promise<T> {
  await assertNotCoolingDown();
  const res = await fetch(path, {
    credentials: 'include',
    headers: restHeaders({
      csrf: cookie('csrftoken'),
      claim: stored(() => sessionStorage, 'www-claim-v2'),
      session: stored(() => localStorage, 'Session'),
      tab: stored(() => sessionStorage, 'TabId'),
      pageId,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      asbd,
    }),
  });
  if (res.status === 429) {
    if (opts.ownRetry) throw new ApiError('Instagram is rate-limiting requests.', 429, true);
    startCooldown();
    throw new ApiError(RATE_LIMIT_MSG, 429, true);
  }
  // A checkpoint answers with a redirect to its page: keep away like on a rate limit.
  if (res.redirected && isChallengeUrl(res.url)) {
    if (!opts.ownRetry) startCooldown();
    throw new ApiError('Instagram wants you to confirm your account. Open instagram.com, finish its check, then try again.', res.status, true);
  }
  if (res.status === 401) throw new ApiError('Instagram refused the request. Make sure you are logged in.', 401);
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ApiError(res.redirected ? 'Not logged in to Instagram.' : `Unexpected response (${res.status})`, res.status);
  }
  if (!res.ok || json.status === 'fail') {
    const msg: string = json.message ?? `Request failed (${res.status})`;
    const limited = isRateLimited(json);
    if (limited && !opts.ownRetry) startCooldown();
    throw new ApiError(limited ? `Instagram blocked the request: ${msg}` : msg, res.status, limited);
  }
  return json as T;
}

/**
 * Reads `username`'s profile page until `find` matches, then stops the download; the page is ~770 KB.
 * Instagram's REST lookups by username (topsearch, web_profile_info) answer 404 since late 2026.
 */
async function fromProfilePage<T>(username: string, find: (html: string) => T | undefined, limit: number): Promise<T | undefined> {
  await assertNotCoolingDown();
  const res = await fetch(`/${encodeURIComponent(username)}/`, { credentials: 'include' });
  if (res.status === 429 || (res.redirected && isChallengeUrl(res.url))) {
    res.body?.cancel().catch(() => {});
    startCooldown();
    throw new ApiError(RATE_LIMIT_MSG, 429, true);
  }
  if (!res.ok || !res.body) return undefined;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let html = '';
  try {
    while (html.length < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      html += value;
      const hit = find(html);
      if (hit !== undefined) return hit;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return undefined;
}

/** `username`'s small profile picture, from the head of their profile page. */
export const profilePicFromPage = (username: string) => fromProfilePage(username, profilePicFromHtml, 200_000);

// ---------- small in-memory caches (page lifetime) ----------
const postCache = new Map<string, Promise<ResolvedPost>>();
const userIdCache = new Map<string, Promise<string>>();

function cached<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let p = map.get(key);
  if (!p) {
    p = load();
    map.set(key, p);
    p.catch(() => map.delete(key));
  }
  return p;
}

class NotLoaded extends ApiError {
  constructor() {
    super('Not loaded by Instagram yet', 0);
  }
}

// ---------- posts / reels ----------
const hasMedia = (m: ApiMedia | null): m is ApiMedia => !!(m?.image_versions2 || m?.carousel_media || m?.video_versions);

function toPost(raw: ApiMedia, shortcode: string): ResolvedPost {
  const post = normalizeMedia(raw);
  post.shortcode ||= shortcode;
  return post;
}

// Instagram's CDN links expire (days, not minutes), and a tab can stay open longer than that. A post is
// looked up again shortly before its links do; without an expiry in them, after an hour.
const LINK_MARGIN = 10 * 60 * 1000;
const NO_EXPIRY_TTL = 60 * 60 * 1000;
const postExpiry = new Map<string, number>();

const expiresAt = (post: ResolvedPost) => {
  const at = linksExpireAt(post.items.map((it) => it.url));
  return at === undefined ? Date.now() + NO_EXPIRY_TTL : at - LINK_MARGIN;
};

/** The post as Instagram's page loaded it, unless its links are about to expire (or it isn't loaded). */
async function knownPost(shortcode: string): Promise<ResolvedPost | null> {
  const raw = await bridgeSafe<ApiMedia | null>('getMedia', { code: shortcode }, null);
  // The Reels tab loads its reels with the cover only: a video without its file isn't usable yet.
  if (!hasMedia(raw) || (raw.media_type === 2 && !raw.video_versions?.length)) return null;
  const post = toPost(raw, shortcode);
  const linksEnd = linksExpireAt(post.items.map((it) => it.url)) ?? Infinity;
  return linksEnd - LINK_MARGIN > Date.now() ? post : null;
}

export async function getPostByShortcode(shortcode: string, offline = false): Promise<ResolvedPost> {
  if (Date.now() >= (postExpiry.get(shortcode) ?? Infinity)) {
    postCache.delete(shortcode);
    postExpiry.delete(shortcode);
  }
  if (offline && !postCache.has(shortcode)) {
    const known = await knownPost(shortcode);
    if (!known) throw new NotLoaded();
    postCache.set(shortcode, Promise.resolve(known));
    postExpiry.set(shortcode, expiresAt(known));
  }
  return cached(postCache, shortcode, async () => {
    // Fast path: Instagram already loaded this media (feed, profile grid, post page).
    let post = await knownPost(shortcode);
    if (!post) {
      const data = await igGet<{ items: ApiMedia[] }>(`/api/v1/media/${shortcodeToPk(shortcode)}/info/`);
      const raw = data.items?.[0];
      if (!raw) throw new ApiError('Post not found', 404);
      post = toPost(raw, shortcode);
    }
    postExpiry.set(shortcode, expiresAt(post));
    return post;
  });
}

// ---------- users ----------
type HdPic = { url: string; width?: number; height?: number };

export interface Friendship {
  following: boolean;
  followed_by: boolean;
}

/** What Instagram's page data says about `username` (id, HD picture, relationship); never sends a request. */
export function knownUser(username: string): Promise<KnownUser | null> {
  return bridgeSafe<KnownUser | null>('getUser', { username }, null);
}

export interface ProfileSummary {
  id: string;
  username: string;
  mediaCount?: number;
  isPrivate?: boolean;
  hd?: HdPic;
}

export async function getUserId(username: string, offline = false): Promise<string> {
  const key = username.toLowerCase();
  if (offline && !userIdCache.has(key)) {
    const known = await knownUser(username);
    if (!known?.id) throw new NotLoaded();
    userIdCache.set(key, Promise.resolve(known.id));
  }
  return cached(userIdCache, key, async () => {
    const known = await knownUser(username);
    if (known?.id) return known.id;
    const id = await fromProfilePage(username, profileIdFromHtml, 600_000);
    if (!id) throw new ApiError('User not found', 404);
    return id;
  });
}

/** Relationship between the logged-in user and `username`, asked from Instagram (knownUser has the free one). */
export async function getFriendship(username: string): Promise<Friendship> {
  const id = await getUserId(username);
  const r = await igGet<{ following?: boolean; followed_by?: boolean }>(`/api/v1/friendships/show/${id}/`);
  return { following: !!r.following, followed_by: !!r.followed_by };
}

/** Everything Instagram knows about the relationship: requests, close friends, mutes, restrict, block… */
export interface FriendshipDetails extends Friendship {
  incoming_request?: boolean;
  outgoing_request?: boolean;
  is_bestie?: boolean;
  is_feed_favorite?: boolean;
  muting?: boolean;
  is_muting_reel?: boolean;
  is_muting_notes?: boolean;
  is_restricted?: boolean;
  blocking?: boolean;
  is_blocking_reel?: boolean;
  subscribed?: boolean;
  is_private?: boolean;
}

export async function getFriendshipDetails(username: string): Promise<FriendshipDetails> {
  const id = await getUserId(username);
  return igGet<FriendshipDetails>(`/api/v1/friendships/show/${id}/`);
}

/** Profile info via Instagram's own profile query (falls back to REST). */
export async function getProfileSummary(username: string): Promise<ProfileSummary> {
  const id = await getUserId(username);
  await assertNotCoolingDown();
  try {
    const u = await bridge<{ media_count?: number; is_private?: boolean; hd_profile_pic_url_info?: HdPic } | null>('profileInfo', { id });
    if (u) return { id, username, mediaCount: u.media_count, isPrivate: u.is_private, hd: u.hd_profile_pic_url_info };
  } catch (e) {
    if ((e as Error).message === 'RATE_LIMITED') {
      startCooldown();
      throw new ApiError(RATE_LIMIT_MSG, 429, true);
    }
    /* no template yet — use REST */
  }
  const info = await igGet<{ user: { media_count?: number; is_private?: boolean; hd_profile_pic_url_info?: HdPic } }>(`/api/v1/users/${id}/info/`);
  return { id, username, mediaCount: info.user.media_count, isPrivate: info.user.is_private, hd: info.user.hd_profile_pic_url_info };
}

/** Avatar shown in the profile header — low-res last resort. */
function headerAvatarUrl(): string | undefined {
  const img = document.querySelector<HTMLImageElement>('main header img, header img');
  return img?.currentSrc || img?.src || undefined;
}

/** Best available profile picture URL (usually 1080px). */
export async function getHdProfilePic(username: string): Promise<HdPic & { userId: string }> {
  const known = await knownUser(username);
  if (known?.hd?.url) return { ...known.hd, userId: known.id };
  const userId = await getUserId(username);
  try {
    const p = await getProfileSummary(username);
    if (p.hd?.url) return { ...p.hd, userId };
  } catch {
    /* fall through */
  }
  const url = headerAvatarUrl();
  if (!url) throw new ApiError('Could not load the profile picture', 404);
  return { url, width: 150, height: 150, userId };
}

// ---------- stories ----------
interface ReelsMediaResponse {
  reels?: Record<string, { items?: ApiMedia[]; user?: { username?: string } }>;
  reels_media?: { id: string; items?: ApiMedia[]; user?: { username?: string } }[];
}

type Reel = { items?: ApiMedia[]; user?: { username?: string } };

// Story trays rarely change while one is open; hovering it again shouldn't fetch it again.
const REEL_TTL = 2 * 60 * 1000;
const reelCache = new Map<string, { at: number; items: Promise<ResolvedPost[]> }>();

/** reelId = user id for a user's stories, or `highlight:<id>` for a highlight. */
export function getReelItems(reelId: string, offline = false): Promise<ResolvedPost[]> {
  const hit = reelCache.get(reelId);
  if (hit && Date.now() - hit.at < REEL_TTL) return hit.items;
  const items = loadReel(reelId, offline);
  const remember = () => void reelCache.set(reelId, { at: Date.now(), items });
  // An offline miss must not answer a click that comes while it is still pending.
  if (offline) items.then(remember, () => {});
  else {
    remember();
    items.catch(() => reelCache.delete(reelId));
  }
  return items;
}

/** The highlights this profile page loaded for `userId` (the first 12), or null when it has none loaded. */
export function getHighlights(userId: string) {
  return bridgeSafe<{ highlights: { id: string; title: string }[]; more: boolean } | null>('getHighlights', { id: userId }, null);
}

/** The posts or reels Instagram already loaded into a profile's grid, and the cursor after them. No request. */
export async function getLoadedGrid(username: string, kind: 'posts' | 'reels'): Promise<{ posts: ResolvedPost[]; next?: string }> {
  const grid = await bridgeSafe<{ items: ApiMedia[]; next: string | null } | null>('getProfileGrid', { username, kind }, null);
  return { posts: (grid?.items ?? []).map(normalizeMedia), next: grid?.next ?? undefined };
}

async function loadReel(reelId: string, offline: boolean): Promise<ResolvedPost[]> {
  // The tray Instagram loaded to show it; the request only when it isn't there.
  const known = await bridgeSafe<Reel | null>('getReel', { id: reelId }, null);
  if (known?.items?.length) return reelPosts(known);
  if (offline) throw new NotLoaded();
  return fetchReel(reelId);
}

async function fetchReel(reelId: string): Promise<ResolvedPost[]> {
  await assertNotCoolingDown();
  // Instagram's own story query first: REST reels_media answers 500 since late 2026.
  try {
    // An answer without the reel: nothing posted right now (or the account is private).
    return reelPosts((await bridge<Reel | null>('reelMedia', { id: reelId }, 30000)) ?? undefined);
  } catch (e) {
    if ((e as Error).message === 'RATE_LIMITED') {
      startCooldown();
      throw new ApiError(RATE_LIMIT_MSG, 429, true);
    }
    /* try REST */
  }
  const data = await igGet<ReelsMediaResponse>(`/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`);
  return reelPosts(data.reels?.[reelId] ?? data.reels_media?.find((r) => r.id === reelId) ?? data.reels_media?.[0]);
}

function reelPosts(reel: Reel | undefined): ResolvedPost[] {
  const owner = reel?.user?.username;
  return (reel?.items ?? []).map((m) => {
    const p = normalizeMedia(m);
    if (owner && p.username === 'unknown') p.username = owner;
    p.shortcode = p.id;
    p.extras = extractStoryExtras(m);
    return p;
  });
}

// ---------- paginated feeds ----------
/** One page of a profile's reels (12), with their play counts, using Instagram's Reels tab query. */
export async function getUserReelsPage(username: string, cursor?: string): Promise<{ posts: ResolvedPost[]; next?: string }> {
  const id = await getUserId(username);
  await assertNotCoolingDown();
  try {
    const page = await bridge<{ items: ApiMedia[]; next: string | null }>('profileReels', { id, after: cursor ?? null }, 30000);
    return { posts: page.items.map(normalizeMedia), next: page.next ?? undefined };
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === 'RATE_LIMITED') {
      startCooldown();
      throw new ApiError(RATE_LIMIT_MSG, 429, true);
    }
    throw new ApiError(msg, 0);
  }
}

/** One page of a profile's posts, using Instagram's own profile-grid query. */
export async function getUserFeedPage(username: string, cursor?: string) {
  await assertNotCoolingDown();
  try {
    const page = await bridge<{ items: ApiMedia[]; next: string | null }>('profilePosts', { username, after: cursor ?? null }, 30000);
    return { posts: page.items.map(normalizeMedia), next: page.next ?? undefined };
  } catch (e) {
    const msg = (e as Error).message;
    if (msg.startsWith('NO_TEMPLATE')) throw new ApiError('Reload this profile page once, then try again (Instagram request format not captured yet).', 0);
    if (msg === 'RATE_LIMITED') {
      startCooldown();
      throw new ApiError(RATE_LIMIT_MSG, 429, true);
    }
    throw new ApiError(msg, 0);
  }
}

interface SavedResponse {
  items?: { media?: ApiMedia }[];
  more_available?: boolean;
  next_max_id?: string | number;
}

/**
 * One page of your saved posts (`collection` 'all') or of one collection, with the request
 * instagram.com's own Saved page sends.
 */
export async function getSavedPage(collection: string, maxId?: string) {
  const base = collection === 'all' ? '/api/v1/feed/saved/posts/' : `/api/v1/feed/collection/${encodeURIComponent(collection)}/posts/`;
  const data = await igGet<SavedResponse>(maxId ? `${base}?${new URLSearchParams({ max_id: maxId })}` : base);
  const posts = (data.items ?? []).map((it) => it.media ?? null).filter(hasMedia).map((m) => normalizeMedia(m));
  const more = data.more_available === true && data.next_max_id != null && data.next_max_id !== '' && posts.length > 0;
  return { posts, next: more ? String(data.next_max_id) : undefined };
}

export interface FriendUser {
  pk: string;
  username: string;
  full_name: string;
  profile_pic_url: string;
  is_verified?: boolean;
  is_private?: boolean;
}

/** One page of a follower or following list. Rate limits are thrown, not cooled down: the scan retries. */
export async function getFriendshipPage(userId: string, kind: 'followers' | 'following', maxId?: string) {
  const qs = new URLSearchParams({ count: '50' });
  if (maxId) qs.set('max_id', maxId);
  const data = await igGet<{ users: FriendUser[]; next_max_id?: string | number; has_more?: boolean; big_list?: boolean }>(
    `/api/v1/friendships/${userId}/${kind}/?${qs}`,
    { ownRetry: true },
  );
  const users = (data.users ?? []).map((u) => ({ ...u, pk: String(u.pk) }));
  // Instagram sometimes leaves next_max_id in place at the very end of a list: has_more and an empty page end it too.
  const more = data.next_max_id != null && data.next_max_id !== '' && data.has_more !== false && users.length > 0;
  return { users, next: more ? String(data.next_max_id) : undefined };
}

// ---------- unfollow ----------
export type UnfollowOutcome = 'unfollowed' | 'failed' | 'blocked';

/**
 * Whether `user` is still in your following list, by searching it the way Instagram's own following
 * dialog does. Null when the lookup failed. A rate limit is thrown (ApiError.rateLimited).
 */
export async function isStillFollowing(user: { pk: string; username: string }): Promise<boolean | null> {
  const me = myUserId();
  if (!me) return null;
  const qs = new URLSearchParams({ count: '12', query: user.username, search_surface: 'follow_list_page' });
  try {
    const data = await igGet<{ users?: { pk: string | number; pk_id?: string; username: string }[] }>(`/api/v1/friendships/${me}/following/?${qs}`, { ownRetry: true });
    const name = user.username.toLowerCase();
    return (data.users ?? []).some((u) => String(u.pk) === user.pk || String(u.pk_id ?? '') === user.pk || u.username.toLowerCase() === name);
  } catch (e) {
    if (e instanceof ApiError && e.rateLimited) throw e;
    return null;
  }
}

/**
 * Unfollows `user` with the request Instagram's own Unfollow button sends. Only counts once Instagram
 * confirms it: its answer says the follow is gone, or your following list no longer has the account.
 * The caller paces calls and starts the cooldown on `blocked`.
 */
export async function unfollowUser(user: { pk: string; username: string }): Promise<{ outcome: UnfollowOutcome; detail: string }> {
  await assertNotCoolingDown();
  let r: { outcome: 'ok' | 'blocked' | 'failed'; following?: boolean; detail: string };
  try {
    r = await bridge('unfollow', { id: user.pk }, 30000);
  } catch (e) {
    return { outcome: 'failed', detail: (e as Error).message };
  }
  if (r.outcome !== 'ok') return { outcome: r.outcome, detail: r.detail };
  if (r.following === true) return { outcome: 'failed', detail: 'Instagram answered, but still shows you following them.' };
  if (r.following === false) return { outcome: 'unfollowed', detail: 'confirmed' };
  let still: boolean | null;
  try {
    still = await isStillFollowing(user);
  } catch {
    return { outcome: 'blocked', detail: 'Instagram rate-limited the check after the unfollow.' };
  }
  if (still === true) return { outcome: 'failed', detail: 'Still in your following list.' };
  if (still === null) return { outcome: 'failed', detail: 'Instagram answered, but the unfollow could not be confirmed.' };
  return { outcome: 'unfollowed', detail: 'confirmed' };
}
