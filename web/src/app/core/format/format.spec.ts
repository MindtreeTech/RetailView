import {
  compactCurrency,
  compactNumber,
  currency,
  DASH,
  decimal,
  direction,
  duration,
  humanise,
  integer,
  percent,
  points,
  shortDate,
  signedPercent,
} from './format';

describe('format', () => {
  describe('compactCurrency', () => {
    it('formats millions with two decimals like the mock-ups', () => {
      expect(compactCurrency(4_820_000)).toBe('$4.82M');
      expect(compactCurrency(1_300_000)).toBe('$1.30M');
      expect(compactCurrency(1_900_000, 1)).toBe('$1.9M');
    });
    it('formats thousands without decimals', () => {
      expect(compactCurrency(412_000)).toBe('$412K');
      expect(compactCurrency(186_400)).toBe('$186K');
    });
    it('keeps cents under $1,000 and handles negatives', () => {
      expect(compactCurrency(68.4)).toBe('$68.40');
      expect(compactCurrency(-2_500)).toBe('-$3K');
    });
    it('shows a dash for missing values', () => {
      expect(compactCurrency(null)).toBe(DASH);
      expect(compactCurrency(undefined)).toBe(DASH);
      expect(compactCurrency(Number.NaN)).toBe(DASH);
    });
  });

  it('currency uses AUD with a $ symbol', () => {
    expect(currency(68.4)).toBe('$68.40');
    expect(currency(1284, 0)).toBe('$1,284');
  });

  it('percent and signedPercent', () => {
    expect(percent(0.386)).toBe('38.6%');
    expect(percent(0.27, 0)).toBe('27%');
    expect(signedPercent(0.043)).toBe('+4.3%');
    expect(signedPercent(-0.015)).toBe('-1.5%');
    expect(signedPercent(0)).toBe('0.0%');
    expect(signedPercent(null)).toBe(DASH);
  });

  it('points uses singular and plural', () => {
    expect(points(0.02, 0)).toBe('+2 points');
    expect(points(-0.01, 0)).toBe('-1 point');
    expect(points(0.005)).toBe('+0.5 points');
  });

  it('compactNumber, integer and decimal', () => {
    expect(compactNumber(1_420_000)).toBe('1.42M');
    expect(compactNumber(212_000)).toBe('212K');
    expect(compactNumber(846)).toBe('846');
    expect(integer(1284)).toBe('1,284');
    expect(decimal(2.14)).toBe('2.1');
  });

  it('shortDate formats ISO dates in en-AU', () => {
    expect(shortDate('2026-11-06')).toBe('6 Nov');
    expect(shortDate('2026-11-06', true)).toBe('6 Nov 2026');
    expect(shortDate(null)).toBe(DASH);
    expect(shortDate('not a date')).toBe(DASH);
  });

  it('duration', () => {
    expect(duration(12)).toBe('12 min');
    expect(duration(125)).toBe('2 h 5 min');
    expect(duration(120)).toBe('2 h');
  });

  it('direction ignores tiny changes', () => {
    expect(direction(0.01)).toBe('up');
    expect(direction(-0.01)).toBe('down');
    expect(direction(0.0001)).toBe('flat');
    expect(direction(null)).toBe('flat');
  });

  it('humanise status codes', () => {
    expect(humanise('STOCK_OUT_RISK')).toBe('Stock-out risk');
    expect(humanise('ON_TRACK')).toBe('On track');
    expect(humanise('REGIONAL_MANAGER')).toBe('Regional manager');
    expect(humanise(null)).toBe(DASH);
  });
});
