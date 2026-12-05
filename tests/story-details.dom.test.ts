// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedPost } from '../src/shared/types';

vi.mock('../src/content/ui/modal', () => ({
  openModal: () => {
    const body = document.createElement('div');
    document.body.replaceChildren(body);
    return { body };
  },
}));

const { openStoryDetails } = await import('../src/content/features/story-details');

const post = (mentions: { username: string; picUrl: string }[]) =>
  ({
    username: 'owner',
    extras: {
      mentions: mentions.map((m) => ({ ...m, fullName: '', hidden: false })),
      hashtags: [],
      locations: [],
      links: [],
      music: [],
      sharedPosts: [],
    },
  }) as unknown as ResolvedPost;

describe('story details', () => {
  it('loads missing mention pictures one at a time and keeps the ones it has', async () => {
    const loadPic = vi.fn(async (u: string) => (u === 'b' ? 'https://cdn/b.jpg' : undefined));
    openStoryDetails(post([{ username: 'a', picUrl: 'https://cdn/a.jpg' }, { username: 'b', picUrl: '' }, { username: 'c', picUrl: '' }]), loadPic);
    await vi.waitFor(() => expect(loadPic).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect([...document.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg']));
    expect(loadPic.mock.calls.map((c) => c[0])).toEqual(['b', 'c']);
    expect(document.querySelectorAll('.ige-user__initial')).toHaveLength(1);
  });

  it('stops asking once the panel is closed', async () => {
    const loadPic = vi.fn(async () => {
      document.body.replaceChildren();
      return undefined;
    });
    openStoryDetails(post([{ username: 'b', picUrl: '' }, { username: 'c', picUrl: '' }]), loadPic);
    await new Promise((r) => setTimeout(r, 10));
    expect(loadPic).toHaveBeenCalledTimes(1);
  });
});
