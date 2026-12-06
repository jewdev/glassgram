import { describe, expect, it, vi } from 'vitest';
import type { DmMessage } from '../src/shared/slide';

vi.mock('../src/content/core/api', () => ({ myUserId: () => 'me' }));
vi.mock('../src/content/core/download', () => ({ inRootFolder: (p: string) => p }));
vi.mock('../src/content/core/bridge', () => ({ bridge: async () => null, onFound: () => () => {}, onPage: () => () => {}, requestScan: () => {} }));
vi.mock('../src/content/core/observer', () => ({ onDomChange: () => () => {} }));
vi.mock('../src/content/core/state', () => ({ getSettings: () => ({}) }));
vi.mock('../src/content/ui/dom', () => ({ h: () => ({}), icon: () => '', shadowHost: () => ({}) }));
vi.mock('../src/content/ui/modal', () => ({ openModal: () => ({}) }));
vi.mock('../src/content/ui/toast', () => ({ toast: () => {} }));
vi.stubGlobal('chrome', { storage: { local: { get: async () => ({}) }, onChanged: { addListener: () => {} } } });

const { chatHtml, chatKey } = await import('../src/content/features/dm-export');

const msg = (over: Partial<DmMessage>): DmMessage => ({ id: 'mid.1', thread: 't', senderId: 'other', username: 'friend', kind: 'TEXT', media: [], ts: Date.UTC(2026, 11, 6, 12), ...over });

describe('chat export', () => {
  it('reads the chat id from the address', () => {
    expect(chatKey('/direct/t/100268381374646/')).toBe('100268381374646');
    expect(chatKey('/direct/inbox/')).toBeUndefined();
  });

  it('marks your own messages, escapes text, and points attachments where they were saved', () => {
    const html = chatHtml(
      'Friend <3',
      [msg({ text: '<b>hi</b> & bye' }), msg({ id: 'mid.2', senderId: 'me', kind: 'IMAGES', media: ['https://cdn/x.jpg', 'https://cdn/v.mp4'] })],
      'me',
      (m, i) => `chat_media/${m.id}_${i}`,
    );
    expect(html).toContain('<title>Friend &#60;3</title>');
    expect(html).toContain('<b>@friend</b>');
    expect(html).toContain('&#60;b&#62;hi&#60;/b&#62; &#38; bye');
    expect(html).not.toContain('<b>hi</b>');
    expect(html).toContain('<div class="m me"><div class="h"><b>You</b>');
    expect(html).toContain('src="chat_media/mid.2_0"');
    expect(html).toContain('2 messages');
  });

  it('shows a video attachment as a player', () => {
    const html = chatHtml('c', [msg({ media: ['https://cdn/v.mp4?x=1'] })], 'me', (m, i) => m.media[i]);
    expect(html).toContain('<video controls src="https://cdn/v.mp4?x=1">');
  });
});
