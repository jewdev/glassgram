import { describe, expect, it } from 'vitest';
import { profileIdFromHtml, profilePicFromHtml } from '../src/content/core/profile-page';

describe('profilePicFromHtml', () => {
  it('reads the profile picture from og:image and decodes it', () => {
    const html = '<meta property="og:type" content="profile" /><meta property="og:image" content="https://scontent.cdninstagram.com/v/t51.2885-19/1_n.jpg?a=1&amp;b=2" />';
    expect(profilePicFromHtml(html)).toBe('https://scontent.cdninstagram.com/v/t51.2885-19/1_n.jpg?a=1&b=2');
  });

  it('ignores a generic share image and a page cut before the tag ends', () => {
    expect(profilePicFromHtml('<meta property="og:image" content="https://static.cdninstagram.com/rsrc.php/logo.png" />')).toBeUndefined();
    expect(profilePicFromHtml('<meta property="og:image" content="https://x/v/t51.2885-19/1_n.jp')).toBeUndefined();
  });
});

describe('profileIdFromHtml', () => {
  // As on instagram.com/<username>/ in December 2026; the viewer's own id appears elsewhere on the page.
  const page = (id: string) =>
    `{"viewer":{"id":"111"},"props":{"id":"${id}","show_suggested_profiles":false,"page_logging":{"name":"profilePage","params":{"page_id":"profilePage_${id}","profile_id":"${id}","sub_path":"posts"}}}}`;

  it("reads the profile's id from its logging params", () => {
    expect(profileIdFromHtml(page('25941485702'))).toBe('25941485702');
  });

  it('finds nothing on a page that is not a profile, or before the params arrive', () => {
    expect(profileIdFromHtml('{"page_logging":{"name":"feedPage","params":{"profile_id":"1"}}}')).toBeUndefined();
    expect(profileIdFromHtml(page('25941485702').slice(0, 120))).toBeUndefined();
  });
});
