// Readers for the HTML of a profile page (instagram.com/<username>/). Instagram's REST lookups by
// username (topsearch, web_profile_info) answer 404 since late 2026; the page still carries both.

/** The profile picture in the page's head (its og:image), or undefined when the page has none. */
export function profilePicFromHtml(html: string): string | undefined {
  const url = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1].replace(/&amp;/g, '&');
  // Profile pictures live under …/t51.<n>-19/; anything else is Instagram's generic share image.
  return url && /^https:\/\/[^/]+\/v\/t51\.[\d.]+-19\//.test(url) ? url : undefined;
}

/** The profile's user id, from the page's logging params (about 280 KB into the page). */
export function profileIdFromHtml(html: string): string | undefined {
  return html.match(/"page_logging":\{"name":"profilePage","params":\{[^}]*?"profile_id":"(\d+)"/)?.[1];
}
