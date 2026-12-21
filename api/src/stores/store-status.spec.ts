import { storeStatus } from './store-status';

describe('storeStatus (DA-07 rules)', () => {
  it.each([
    [0.082, 0.97, 'LEADING'],
    [0.05, 0.95, 'LEADING'], // boundaries are inclusive
    [0.049, 0.97, 'ON_TRACK'],
    [0.08, 0.94, 'ON_TRACK'],
    [0.034, 0.94, 'ON_TRACK'],
    [0.0, 0.9, 'ON_TRACK'],
    [-0.026, 0.97, 'ATTENTION'], // sales below last year
    [0.1, 0.89, 'ATTENTION'], // availability below 90%
    [-0.043, 0.83, 'ATTENTION'],
  ])('vsLy %p, availability %p -> %s', (vsLy, availability, expected) => {
    expect(storeStatus(vsLy, availability)).toBe(expected);
  });

  it('never marks a store LEADING without both measures', () => {
    expect(storeStatus(0.2, null)).toBe('ON_TRACK');
    expect(storeStatus(null, 0.99)).toBe('ON_TRACK');
    expect(storeStatus(null, null)).toBe('ON_TRACK');
  });

  it('still flags ATTENTION when only one measure is known and it breaches', () => {
    expect(storeStatus(null, 0.5)).toBe('ATTENTION');
    expect(storeStatus(-0.1, null)).toBe('ATTENTION');
  });
});
