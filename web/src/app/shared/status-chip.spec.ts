import { TestBed } from '@angular/core/testing';
import { StatusChip, toneFor } from './status-chip';

describe('StatusChip', () => {
  async function render(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(StatusChip);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('always shows text for the status (colour is not the only cue)', async () => {
    const el = await render({ status: 'STOCK_OUT_RISK' });
    expect(el.textContent?.trim()).toBe('Stock-out risk');
    expect(el.classList).toContain('rv-chip--bad');
  });

  it('uses label and tone overrides', async () => {
    const el = await render({ label: '+7.1%', tone: 'good' });
    expect(el.textContent?.trim()).toBe('+7.1%');
    expect(el.classList).toContain('rv-chip--good');
  });

  it('maps statuses to tones', () => {
    expect(toneFor('LEADING')).toBe('good');
    expect(toneFor('ATTENTION')).toBe('warn');
    expect(toneFor('review')).toBe('bad');
    expect(toneFor('UNKNOWN_CODE')).toBe('neutral');
    expect(toneFor(null)).toBe('neutral');
  });
});
