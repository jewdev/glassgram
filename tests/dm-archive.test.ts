import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DmMessage } from '../src/shared/slide';

vi.mock('../src/content/core/api', () => ({ myUserId: () => 'me' }));
vi.mock('../src/content/core/download', () => ({ inRootFolder: (p: string) => p }));
vi.mock('../src/content/core/observer', () => ({ onDomChange: () => () => {} }));
vi.mock('../src/content/core/state', () => ({ getSettings: () => settings }));
vi.mock('../src/content/core/bridge', () => ({ bridgeSafe: async () => '1002', onFound: () => () => {}, onPage: () => () => {}, requestScan: () => {} }));
// Elements as plain records, so a test can find a button by its text and click it.
type El = { attrs: Record<string, any>; kids: unknown[]; append: () => void; replaceChildren: () => void };
const el = (attrs: Record<string, any> = {}, kids: unknown[] = []): El => ({ attrs, kids, append() {}, replaceChildren() {} });
const footer: El[] = [];
vi.mock('../src/content/ui/dom', () => ({ h: (_tag: string, attrs: Record<string, any>, ...kids: unknown[]) => el(attrs, kids), icon: () => '', shadowHost: () => ({}) }));
vi.mock('../src/content/ui/modal', () => ({ openModal: () => ({ body: el(), footer: { append: (...els: El[]) => footer.push(...els) } }) }));
vi.mock('../src/content/ui/toast', () => ({ toast: () => {} }));

let settings: Record<string, unknown> = {};
const store: Record<string, unknown> = {};
const set = vi.fn(async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)));
const sendMessage = vi.fn(async (_msg: unknown) => ({ ok: true, count: 1 }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  for (const k of Object.keys(store)) delete store[k];
  set.mockClear();
  sendMessage.mockClear();
  footer.length = 0;
  settings = { 'dm.keepFor': '30' };
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { querySelectorAll: () => [] });
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      local: {
        // Slow reads, so two batches overlap while their storage loads are in flight.
        get: async (keys: string | string[]) => {
          await new Promise((r) => setTimeout(r, 10));
          return Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
        },
        getKeys: async () => Object.keys(store),
        set,
        remove: async (keys: string | string[]) => [keys].flat().forEach((k) => delete store[k]),
      },
      onChanged: { addListener: () => {} },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const msg = (id: string, ts = Date.now()): DmMessage => ({ id, thread: 't1', senderId: 'them', kind: 'TEXT', text: id, media: [], ts });

/** Runs `p` past the slow storage reads and the debounced save. */
async function settle(p: Promise<unknown>) {
  await vi.advanceTimersByTimeAsync(20);
  await p;
  await vi.advanceTimersByTimeAsync(1500);
}

describe('dm-archive handle', () => {
  it('keeps messages from two batches for the same chat that arrive together', async () => {
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(Promise.all([handle([{ type: 'message', message: msg('a') }]), handle([{ type: 'message', message: msg('b') }])]));
    expect(Object.keys(store['ige.dm.t.t1'] as object).sort()).toEqual(['a', 'b']);
  });

  it("doesn't overwrite what another tab saved", async () => {
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([{ type: 'message', message: msg('a') }, { type: 'message', message: msg('b') }]));
    // Another tab, still holding an older copy, saves its own messages and an unsend.
    store['ige.dm.t.t1'] = { a: msg('a'), c: msg('c') };
    store['ige.dm.u.x'] = { ...msg('x'), unsentAt: 1 };
    await settle(handle([{ type: 'message', message: msg('d') }, { type: 'unsend', id: 'b', thread: 't1' }]));
    expect(Object.keys(store['ige.dm.t.t1'] as object).sort()).toEqual(['a', 'c', 'd']);
    expect(Object.keys(store).filter((k) => k.startsWith('ige.dm.u.')).sort()).toEqual(['ige.dm.u.b', 'ige.dm.u.x']);
  });

  it('moves unsent messages from the old single key to one key each', async () => {
    store['ige.dm.unsent'] = { a: { ...msg('a'), unsentAt: 1 } };
    store['ige.dmArchive'] = { b: { ...msg('b'), unsentAt: 2 }, c: msg('c') };
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([]));
    expect(Object.keys(store).sort()).toEqual(['ige.dm.u.a', 'ige.dm.u.b']);
  });

  it('caps each chat even when kept forever', async () => {
    settings = { 'dm.keepFor': '0' };
    const old = Date.now() - 1000 * 86_400_000;
    store['ige.dm.t.t1'] = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`m${i}`, msg(`m${i}`, old + i)]));
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([{ type: 'message', message: msg('new') }]));
    const kept = store['ige.dm.t.t1'] as Record<string, DmMessage>;
    expect(Object.keys(kept)).toHaveLength(2000);
    expect(kept.new).toBeDefined();
    expect(kept.m0).toBeUndefined(); // the oldest one made room
  });

  const photo = (id: string): DmMessage => ({
    ...msg(id, new Date(2026, 9, 5, 12, 30, 45).getTime()),
    kind: 'IMAGE',
    username: 'alice',
    media: ['https://scontent.cdninstagram.com/v/photo.jpg?oh=1', 'https://scontent.cdninstagram.com/v/clip.mp4?oh=2'],
  });

  it('saves the attachments of an unsent message', async () => {
    settings = { 'dm.keepFor': '30', 'dm.saveUnsentMedia': true };
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([{ type: 'message', message: photo('xxabc123') }, { type: 'unsend', id: 'xxabc123', thread: 't1' }]));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const { jobs } = sendMessage.mock.calls[0][0] as { jobs: { url: string; filename: string; once: boolean }[] };
    expect(jobs.map((j) => j.filename)).toEqual(['DMs/Unsent/alice_2026-10-05_12-30-45_abc123_1.jpg', 'DMs/Unsent/alice_2026-10-05_12-30-45_abc123_2.mp4']);
    expect(jobs.every((j) => j.once)).toBe(true);
    expect((store['ige.dm.u.xxabc123'] as { mediaSaved?: boolean }).mediaSaved).toBe(true);
    expect((store['ige.dm.u.xxabc123'] as { chat?: string }).chat).toBe('1002'); // the link id, looked up at unsend
  });

  it("doesn't save attachments when that setting is off", async () => {
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([{ type: 'message', message: photo('p') }, { type: 'unsend', id: 'p', thread: 't1' }]));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps what an edited message said before', async () => {
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(handle([{ type: 'message', message: msg('e') }, { type: 'edit', thread: 't1', id: 'e', text: 'new', at: 5 }]));
    const kept = (store['ige.dm.t.t1'] as Record<string, { text: string; edits: unknown[] }>).e;
    expect(kept.text).toBe('new');
    expect(kept.edits).toEqual([{ text: 'e', at: 5 }]);
    // Kept on its own key too, so it outlives the chat's recent messages and shows in the list.
    expect((store['ige.dm.e.e'] as { edits: unknown[] }).edits).toEqual([{ text: 'e', at: 5 }]);
  });

  it('keeps every earlier text, and lists an edited message once it is unsent', async () => {
    const { handle } = await import('../src/content/features/dm-archive');
    await settle(
      handle([
        { type: 'message', message: msg('f') },
        { type: 'edit', thread: 't1', id: 'f', text: 'two', at: 5 },
        { type: 'edit', thread: 't1', id: 'f', text: 'three', at: 6 },
        { type: 'unsend', thread: 't1', id: 'f' },
      ]),
    );
    expect(store['ige.dm.e.f']).toBeUndefined();
    const un = store['ige.dm.u.f'] as { text: string; edits: unknown[] };
    expect(un.text).toBe('three');
    expect(un.edits).toEqual([
      { text: 'f', at: 5 },
      { text: 'two', at: 6 },
    ]);
  });

  it("clears only the open chat's unsent messages from its own list", async () => {
    store['ige.dm.u.a'] = { ...msg('a'), thread: 't1', unsentAt: 1 };
    store['ige.dm.u.b'] = { ...msg('b'), thread: 't2', unsentAt: 2 };
    const { openUnsentMessages } = await import('../src/content/features/dm-archive');
    await settle(openUnsentMessages('t1'));
    const clear = footer.find((b) => b.kids.includes('Clear this chat'));
    expect(clear).toBeDefined();
    await settle(clear!.attrs.onClick());
    expect(Object.keys(store).filter((k) => k.startsWith('ige.dm.u.'))).toEqual(['ige.dm.u.b']);
  });

  it('keeps the biggest of the size variants of one file', async () => {
    const { uniqueMediaUrls } = await import('../src/content/features/dm-archive');
    const small = 'https://scontent.cdninstagram.com/v/photo.jpg?stp=dst-jpg_s150x150_tt6&oh=a';
    const full = 'https://scontent.cdninstagram.com/v/photo.jpg?oh=b';
    const clip = 'https://scontent.cdninstagram.com/v/clip.mp4?oh=c';
    expect(uniqueMediaUrls([small, full, clip])).toEqual([full, clip]);
  });
});
