import { csvCell, toCsv } from './csv';

describe('CSV export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('Bondi, Junction')).toBe('"Bondi, Junction"');
    expect(csvCell('6" plate')).toBe('"6"" plate"');
    expect(csvCell('a\nb')).toBe('"a\nb"');
  });

  it('neutralises spreadsheet formulas but keeps numbers', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+61 2 9999')).toBe("'+61 2 9999");
    expect(csvCell(-0.043)).toBe('-0.043');
  });

  it('renders null/undefined as empty and dates as ISO', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(new Date('2026-12-09T00:00:00Z'))).toBe('2026-12-09T00:00:00.000Z');
  });

  it('builds a document with a header and CRLF line endings', () => {
    const csv = toCsv(
      [
        { header: 'Store', value: (r: { s: string; n: number }) => r.s },
        { header: 'Sales', value: (r) => r.n },
      ],
      [
        { s: 'Morley', n: 198000 },
        { s: 'Marion', n: 186000 },
      ],
    );
    expect(csv).toBe('Store,Sales\r\nMorley,198000\r\nMarion,186000\r\n');
  });
});
