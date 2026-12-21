import { TestBed } from '@angular/core/testing';
import { KpiTile } from './kpi-tile';

describe('KpiTile', () => {
  it('renders label, value and comparison', async () => {
    const fixture = TestBed.createComponent(KpiTile);
    fixture.componentRef.setInput('label', 'Net sales');
    fixture.componentRef.setInput('value', '$4.82M');
    fixture.componentRef.setInput('sub', '+4.3% vs. last year');
    fixture.componentRef.setInput('trend', 'up');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Net sales');
    expect(el.textContent).toContain('$4.82M');
    expect(el.textContent).toContain('+4.3% vs. last year');
    expect(el.getAttribute('role')).toBe('group');
    expect(el.querySelector('rv-icon')).not.toBeNull();
  });

  it('acts as a button when clickable', async () => {
    const fixture = TestBed.createComponent(KpiTile);
    fixture.componentRef.setInput('label', 'Out of stock');
    fixture.componentRef.setInput('value', '312');
    fixture.componentRef.setInput('clickable', true);
    let activated = 0;
    fixture.componentInstance.activate.subscribe(() => activated++);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.getAttribute('role')).toBe('button');
    expect(el.getAttribute('tabindex')).toBe('0');
    el.click();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(activated).toBe(2);
  });
});
