import { convertToParamMap } from '@angular/router';
import { parseFilters, toQuery } from './filter-state';

describe('filter state', () => {
  it('defaults to the last 7 days and no filters', () => {
    const f = parseFilters(convertToParamMap({}));
    expect(f.days).toBe(7);
    expect(f.region).toBeNull();
    expect(f.channel).toBeNull();
  });

  it('reads valid values from the URL', () => {
    const f = parseFilters(convertToParamMap({ days: '28', region: 'NSW', storeId: '101', channel: 'ONLINE', category: 'Home' }));
    expect(f).toMatchObject({ days: 28, region: 'NSW', storeId: '101', channel: 'ONLINE', category: 'Home' });
  });

  it('ignores invalid period and channel values', () => {
    const f = parseFilters(convertToParamMap({ days: '9999', channel: 'FAX' }));
    expect(f.days).toBe(7);
    expect(f.channel).toBeNull();
  });

  it('toQuery drops empty values', () => {
    expect(toQuery({ days: 7, region: null, storeId: '', category: undefined, page: 0 })).toEqual({ days: '7', page: '0' });
  });
});
