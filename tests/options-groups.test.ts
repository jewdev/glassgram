import { describe, expect, it } from 'vitest';
import { groupFromHash, panelShown } from '../src/options/groups';

describe('settings groups', () => {
  const ids = ['downloads', 'feed', 'privacy'];

  it('opens the group the address names, else the fallback', () => {
    expect(groupFromHash('#feed', ids, 'downloads')).toBe('feed');
    expect(groupFromHash('#update', ids, 'downloads')).toBe('downloads');
    expect(groupFromHash('', ids, 'downloads')).toBe('downloads');
  });

  it('shows only the open group, or every match while searching', () => {
    expect(panelShown('feed', 'feed', '', false)).toBe(true);
    expect(panelShown('privacy', 'feed', '', true)).toBe(false);
    expect(panelShown('privacy', 'feed', 'seen', true)).toBe(true);
    expect(panelShown('feed', 'feed', 'seen', false)).toBe(false);
  });
});
