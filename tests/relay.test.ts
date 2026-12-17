import { describe, expect, it } from 'vitest';
import { denormalize, findHighlights, findMedia, findProfileGrid, findReel, findThread, findUser, type RelaySource } from '../src/shared/relay';

/** A record source like the one Instagram's Relay environment exposes (shapes from instagram.com). */
function source(records: Record<string, Record<string, unknown>>): RelaySource {
  return { get: (id) => records[id], getRecordIDs: () => Object.keys(records) };
}

const store = source({
  'XDTMediaDict:1': {
    __id: 'XDTMediaDict:1',
    __typename: 'XDTMediaDict',
    code: 'ABC',
    pk: '1',
    media_type: 8,
    user: { __ref: 'XDTUserDict:9' },
    caption: { __ref: 'XDTCommentDict:5' },
    image_versions2: { __ref: 'iv:1' },
    carousel_media: { __refs: ['XDTMediaDict:2'] },
    video_versions: null,
  },
  'XDTMediaDict:2': { __id: 'XDTMediaDict:2', pk: '2', media_type: 1, image_versions2: { __ref: 'iv:2' }, video_versions: null },
  'iv:1': { __id: 'iv:1', candidates: { __refs: ['c:1'] } },
  'iv:2': { __id: 'iv:2', candidates: { __refs: ['c:2', 'c:missing'] } },
  'c:1': { __id: 'c:1', url: 'https://cdn/1.jpg', width: 1080, height: 1080 },
  'c:2': { __id: 'c:2', url: 'https://cdn/2.jpg', width: 640, height: 640 },
  'XDTCommentDict:5': { text: 'hello' },
  'XDTUserDict:9': {
    __typename: 'XDTUserDict',
    pk: '9',
    username: 'Someone',
    profile_pic_url: 'https://cdn/pic.jpg',
    friendship_status: { __ref: 'fs:9' },
    hd_profile_pic_url_info: { __ref: 'hd:9' },
  },
  'fs:9': { following: true, followed_by: false },
  'hd:9': { url: 'https://cdn/hd.jpg', width: 1080, height: 1080 },
  'XDTReelDict:9': { id: '9', items: { __refs: ['XDTMediaDict:2'] }, user: { __ref: 'XDTUserDict:9' } },
});

describe('denormalize', () => {
  it('follows __ref / __refs and drops Relay bookkeeping', () => {
    const out = denormalize(store, store.get('XDTMediaDict:2')) as any;
    expect(out).toEqual({ pk: '2', media_type: 1, image_versions2: { candidates: [{ url: 'https://cdn/2.jpg', width: 640, height: 640 }, null] }, video_versions: null });
  });

  it('reads fields stored with arguments under their plain name, unless the plain one exists', () => {
    const src = source({ a: { 'items(first:12)': [1], 'name(x:1)': 'args', name: 'plain' } });
    expect(denormalize(src, src.get('a'))).toEqual({ items: [1], name: 'plain' });
  });

  it('stops at cycles and at the depth limit', () => {
    const src = source({ a: { __id: 'a', next: { __ref: 'b' } }, b: { __id: 'b', next: { __ref: 'a' } } });
    expect(denormalize(src, src.get('a'))).toEqual({ next: { next: null } });
    expect(denormalize(source({ a: { x: { __ref: 'b' } }, b: { y: 1 } }), { __ref: 'a' }, 1)).toEqual({ x: null });
  });
});

describe('lookups', () => {
  it('finds a post by shortcode in the shape normalizeMedia expects', () => {
    const m = findMedia(store, 'ABC') as any;
    expect(m.user.username).toBe('Someone');
    expect(m.caption.text).toBe('hello');
    expect(m.carousel_media[0].image_versions2.candidates[0].url).toBe('https://cdn/2.jpg');
    expect(findMedia(store, 'nope')).toBeNull();
  });

  it('returns only what media.ts reads, and nothing a MessagePort cannot clone', () => {
    const src = source({
      m: { code: 'X', pk: '1', image_versions2: { __ref: 'iv' }, user: { __ref: 'u' }, getter: () => 1, big_unused_field: { __ref: 'u' } },
      iv: { candidates: [{ url: 'https://cdn/x.jpg', width: 1, height: 1, lazy: () => 2 }] },
      u: { username: 'someone', pk: '9', huge: 'x'.repeat(1000), feed: { __ref: 'm' } },
    });
    const m = findMedia(src, 'X')!;
    expect(m).toEqual({ pk: '1', code: 'X', image_versions2: { candidates: [{ url: 'https://cdn/x.jpg', width: 1, height: 1 }] }, user: { username: 'someone', pk: '9' } });
    expect(() => structuredClone(m)).not.toThrow();
  });

  it('finds a user case-insensitively, with relationship and pictures', () => {
    expect(findUser(store, 'someone')).toEqual({
      id: '9',
      pic: 'https://cdn/pic.jpg',
      fs: { following: true, followed_by: false },
      hd: { url: 'https://cdn/hd.jpg', width: 1080, height: 1080 },
    });
    expect(findUser(store, 'nobody')).toBeNull();
  });

  it('leaves out a relationship Instagram has not loaded', () => {
    const src = source({ u: { pk: 1, username: 'x' } });
    expect(findUser(src, 'x')).toEqual({ id: '1', fs: undefined, hd: undefined });
  });

  it('finds a story tray by reel id', () => {
    const reel = findReel(store, '9')!;
    expect(reel.items).toHaveLength(1);
    expect(reel.user?.username).toBe('Someone');
    expect(findReel(store, 'highlight:1')).toBeNull();
  });
});

describe('findHighlights', () => {
  // As instagram.com's profile page stores its highlights tray (December 2026).
  const conn = 'client:root:xdt_api__v1__user_id__paginated_highlights_tray_connection(first:"12",user_id:"25")';
  const tray = (hasNext: boolean) =>
    source({
      'client:root': {
        'xdt_api__v1__user_id__paginated_highlights_tray_connection(first:"12",user_id:"25")': { __ref: conn },
        'xdt_api__v1__user_id__paginated_highlights_tray_connection(first:"12",user_id:"99")': { __ref: 'other' },
      },
      [conn]: { edges: { __refs: ['e1', 'e2'] }, page_info: { __ref: 'pi' } },
      e1: { node: { __ref: 'XDTReelDict:highlight:2' } },
      e2: { node: { __ref: 'XDTReelDict:highlight:1' } },
      'XDTReelDict:highlight:2': { id: 'highlight:2', title: 'Trips' },
      'XDTReelDict:highlight:1': { id: 'highlight:1' },
      pi: { has_next_page: hasNext },
    });

  it("lists the user's highlights in the tray's order", () => {
    expect(findHighlights(tray(false), '25')).toEqual({
      highlights: [
        { id: 'highlight:2', title: 'Trips' },
        { id: 'highlight:1', title: '' },
      ],
      more: false,
    });
  });

  it('says when Instagram has more than it loaded, and finds nothing for another user', () => {
    expect(findHighlights(tray(true), '25')?.more).toBe(true);
    expect(findHighlights(tray(false), '7')).toBeNull();
  });
});

describe('findThread', () => {
  // As instagram.com stores an open chat (December 2026): the link's id is the thread_key.
  const chat = source({
    'XFBIGDirectViewerThread:1': { __typename: 'XFBIGDirectViewerThread', thread_key: '1002', thread_fbid: '555', thread_title: 'Friend' },
    'SlideMessage:a': { message_id: 'mid.a', thread_fbid: '555', timestamp_ms: '1', sender_fbid: '9', sender: { __ref: 'SlideUser:9' }, text_body: 'hi' },
    'SlideMessage:b': { message_id: 'mid.b', thread_fbid: '777', timestamp_ms: '2', sender_fbid: '9', text_body: 'other chat' },
    'SlideUser:9': { igid: '42', user_dict: { __ref: 'XDTUserDict:42' } },
    'XDTUserDict:42': { username: 'friend' },
  });

  it("finds the chat's messages by the id in its link, with their senders", () => {
    const t = findThread(chat, '1002')!;
    expect(t.title).toBe('Friend');
    expect(findThread(chat, '555')?.key).toBe('1002'); // and the link's id from the messages' id
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({ message_id: 'mid.a', text_body: 'hi', sender: { igid: '42', user_dict: { username: 'friend' } } });
  });

  it('finds nothing for a chat it has not loaded', () => {
    expect(findThread(chat, '999')).toBeNull();
  });
});

describe('findProfileGrid', () => {
  // As instagram.com stores a profile's grids (December 2026): every page merged into one connection.
  const postsKey = '__PolarisProfilePostsTabContentQuery_connection_xdt_api__v1__feed__user_timeline_graphql_connection_connection(username:"Someone")';
  const reelsKey = '__PolarisProfileReelsTabContentQuery_clips_connection_connection(data:{"page_size":12})';
  const media = (code: string, over: Record<string, unknown> = {}) => ({ code, media_type: 2, like_count: 5, play_count: 90, image_versions2: { candidates: [] }, ...over });
  const src = source({
    'client:root': { [postsKey]: { __ref: 'pc' } },
    pc: { edges: { __refs: ['pe1', 'pe2'] }, page_info: { __ref: 'ppi' } },
    pe1: { node: { __ref: 'P1' } },
    pe2: { node: { __ref: 'P2' } },
    P1: media('AAA', { media_type: 1, play_count: undefined }),
    P2: media('BBB', { comment_count: 3 }),
    ppi: { has_next_page: true, end_cursor: 'CUR' },
    'XDTUserDict:9': { username: 'someone', [reelsKey]: { __ref: 'rc' } },
    rc: { edges: { __refs: ['re1'] }, page_info: { __ref: 'rpi' } },
    re1: { node: { __ref: 'clip1' } },
    clip1: { __typename: 'XDTClipsItemDict', media: { __ref: 'R1' } },
    R1: media('RRR'),
    rpi: { has_next_page: false, end_cursor: 'END' },
  });

  it("reads every post the profile's grid loaded, with its counts and the next cursor", () => {
    const grid = findProfileGrid(src, 'someone', 'posts')!;
    expect(grid.items.map((m) => m.code)).toEqual(['AAA', 'BBB']);
    expect(grid.items[1]).toMatchObject({ like_count: 5, comment_count: 3, play_count: 90 });
    expect(grid.next).toBe('CUR');
  });

  it("unwraps the Reels tab's items, and has no cursor after the last page", () => {
    expect(findProfileGrid(src, 'SOMEONE', 'reels')).toMatchObject({ items: [{ code: 'RRR', play_count: 90 }], next: null });
  });

  it("is null for a profile whose grid didn't load", () => {
    expect(findProfileGrid(src, 'other', 'posts')).toBeNull();
    expect(findProfileGrid(src, 'other', 'reels')).toBeNull();
  });
});
