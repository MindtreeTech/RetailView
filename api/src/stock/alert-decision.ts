import { BadRequestException, ConflictException } from '@nestjs/common';

export type AlertStatus = 'OPEN' | 'ACCEPTED' | 'DISMISSED' | 'DONE' | 'CLOSED';
export type AlertDecision = 'ACCEPT' | 'DISMISS' | 'DONE';

const TARGET: Record<AlertDecision, AlertStatus> = { ACCEPT: 'ACCEPTED', DISMISS: 'DISMISSED', DONE: 'DONE' };

/**
 * People decide (design principle): a decision only records what the person chose.
 * The platform never places or changes purchase orders.
 *  - OPEN     -> ACCEPTED | DISMISSED | DONE
 *  - ACCEPTED -> DISMISSED | DONE
 *  - DISMISS requires a reason; every other status is final (409).
 */
export function resolveDecision(current: AlertStatus, decision: AlertDecision, reason?: string | null): { status: AlertStatus; reason: string | null } {
  const trimmed = reason?.trim() ? reason.trim() : null;
  if (decision === 'DISMISS' && !trimmed) {
    throw new BadRequestException('A reason is required to dismiss an alert');
  }
  if (current !== 'OPEN' && current !== 'ACCEPTED') {
    throw new ConflictException(`Alert is ${current} and can no longer be changed`);
  }
  if (current === 'ACCEPTED' && decision === 'ACCEPT') {
    throw new ConflictException('Alert is already accepted');
  }
  return { status: TARGET[decision], reason: trimmed };
}
