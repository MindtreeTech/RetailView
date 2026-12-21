import { BadRequestException, ConflictException } from '@nestjs/common';
import { resolveDecision } from './alert-decision';

describe('resolveDecision (people decide)', () => {
  it('accepts an open alert', () => {
    expect(resolveDecision('OPEN', 'ACCEPT')).toEqual({ status: 'ACCEPTED', reason: null });
  });

  it('requires a non-blank reason to dismiss', () => {
    expect(() => resolveDecision('OPEN', 'DISMISS')).toThrow(BadRequestException);
    expect(() => resolveDecision('OPEN', 'DISMISS', '   ')).toThrow(BadRequestException);
    expect(resolveDecision('OPEN', 'DISMISS', '  Promo stock arriving  ')).toEqual({ status: 'DISMISSED', reason: 'Promo stock arriving' });
  });

  it('allows DONE and DISMISS after ACCEPT', () => {
    expect(resolveDecision('ACCEPTED', 'DONE', 'Transferred')).toEqual({ status: 'DONE', reason: 'Transferred' });
    expect(resolveDecision('ACCEPTED', 'DISMISS', 'Not needed').status).toBe('DISMISSED');
  });

  it('rejects accepting twice', () => {
    expect(() => resolveDecision('ACCEPTED', 'ACCEPT')).toThrow(ConflictException);
  });

  it.each(['DISMISSED', 'DONE', 'CLOSED'] as const)('treats %s as final', (status) => {
    expect(() => resolveDecision(status, 'ACCEPT')).toThrow(ConflictException);
    expect(() => resolveDecision(status, 'DONE')).toThrow(ConflictException);
  });
});
