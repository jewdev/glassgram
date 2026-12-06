// Which settings group the page shows: the one in the address (#feed), else the first. While a
// search is typed, every group with a match shows instead.

/** The group `hash` names, or `fallback` when it names none of `ids` (e.g. #update). */
export function groupFromHash(hash: string, ids: string[], fallback: string): string {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  return ids.includes(id) ? id : fallback;
}

/** Whether a group's panel shows: the open group, or any group matching the search. */
export function panelShown(id: string, open: string, query: string, matches: boolean): boolean {
  return query ? matches : id === open;
}
