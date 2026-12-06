import { describe, expect, it } from 'vitest';
import { postsCsv, rankPosts } from '../src/content/core/post-csv';
import type { ResolvedPost } from '../src/shared/types';

const item = (type: 'image' | 'video') => ({ id: '1', url: 'https://x/y.jpg', type, width: 1, height: 1, ext: 'jpg' });
const post = (over: Partial<ResolvedPost>): ResolvedPost => ({ id: '1', shortcode: 'ABCDE', username: 'someone', takenAt: 1762560000, caption: '', items: [item('image')], ...over });

describe('postsCsv', () => {
  it('writes a header and one row per post', () => {
    const lines = postsCsv([
      post({ caption: 'hi "there"\nline 2' }),
      post({ shortcode: 'VVVVV', items: [item('video')] }),
      post({ shortcode: 'CCCCC', items: [item('image'), item('video')] }),
    ]).split('\r\n');
    expect(lines[0]).toBe('link,username,date,type,files,likes,comments,caption');
    expect(lines[1]).toBe('"https://www.instagram.com/p/ABCDE/","someone","2025-11-08T00:00:00.000Z","photo","1","","","hi ""there""\nline 2"');
    expect(lines[2]).toContain('"video","1"');
    expect(lines[3]).toContain('"carousel","2"');
  });

  it('keeps captions from running as spreadsheet formulas', () => {
    expect(postsCsv([post({ caption: '=HYPERLINK("x")' })])).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('writes likes and comments when Instagram sent them', () => {
    expect(postsCsv([post({ likes: 1200, comments: 0 })])).toContain('"1","1200","0",');
  });
});

describe('rankPosts', () => {
  const p = (shortcode: string, likes?: number, comments?: number) => post({ shortcode, likes, comments });
  const posts = [p('A', 5, 9), p('B', 50, 1), p('C'), p('D', 20, 3)];

  it('keeps the top posts by likes or comments, posts without counts last', () => {
    expect(rankPosts(posts, 'likes', 3).map((x) => x.shortcode)).toEqual(['B', 'D', 'A']);
    expect(rankPosts(posts, 'comments', 10).map((x) => x.shortcode)).toEqual(['A', 'D', 'B', 'C']);
  });

  it('ranks reels by views', () => {
    const reels = [post({ shortcode: 'A', views: 10 }), post({ shortcode: 'B', views: 300 }), post({ shortcode: 'C' })];
    expect(rankPosts(reels, 'views', 3).map((x) => x.shortcode)).toEqual(['B', 'A', 'C']);
  });

  it('leaves the newest-first order alone', () => {
    expect(rankPosts(posts, 'newest', 1)).toBe(posts);
  });
});
