import { STAMP_ORDER_FLOW, type StampOrderStatus } from '@vc/shared';

/** Messages the admin UI shows for 409s (kept here so tests and services share them). */
export const ADMIN_MESSAGES = {
  questionUsed:
    'This question has been used in an exam; switch it off instead.',
  stampFlow: (from: StampOrderStatus, to: StampOrderStatus) =>
    from === to && STAMP_ORDER_FLOW[from].length
      ? `This order is already ${from.toLowerCase()}.`
      : STAMP_ORDER_FLOW[from].length
      ? `A ${from.toLowerCase()} order cannot be moved to ${to.toLowerCase()}. Next allowed: ${STAMP_ORDER_FLOW[from].map((s) => s.toLowerCase()).join(' or ')}.`
      : `This order is already ${from.toLowerCase()} and cannot be changed.`,
  courseSlugTaken: 'A course with this slug already exists.',
  serviceSlugTaken: 'A service with this slug already exists.',
  stampNameTaken: 'A stamp type with this name already exists.',
  emailTaken: 'An account with this email already exists.',
  selfRole: 'You cannot change your own role.',
  selfDelete: 'You cannot delete your own account.',
  lastAdmin: 'There must always be at least one admin.',
  notStudent: 'No verified student has this Registration No.',
  noStudents: 'There are no verified students to send this to.',
} as const;

/**
 * True when the stamp order may move from `from` to `to`: only the moves in STAMP_ORDER_FLOW (the contract's
 * "else 409" includes setting the same status again, so DELIVERED and CANCELLED are truly final).
 * A PATCH without `status` (price only) does not call this.
 */
export function canMoveStampOrder(
  from: StampOrderStatus,
  to: StampOrderStatus,
): boolean {
  return STAMP_ORDER_FLOW[from].includes(to);
}

export type UserChangeCheck = { ok: true } | { ok: false; message: string };

/**
 * Staff account rules: nobody changes their own role or deletes themselves, and the last ADMIN can
 * never be demoted or deleted. `adminCount` = ADMIN accounts right now (including the target).
 */
export function checkUserChange(input: {
  actorId: string;
  target: { id: string; role: 'STAFF' | 'ADMIN' };
  change: { kind: 'delete' } | { kind: 'update'; role?: 'STAFF' | 'ADMIN' };
  adminCount: number;
}): UserChangeCheck {
  const { actorId, target, change, adminCount } = input;
  const self = actorId === target.id;
  if (change.kind === 'delete') {
    if (self) return { ok: false, message: ADMIN_MESSAGES.selfDelete };
    if (target.role === 'ADMIN' && adminCount <= 1)
      return { ok: false, message: ADMIN_MESSAGES.lastAdmin };
    return { ok: true };
  }
  if (change.role !== undefined && change.role !== target.role) {
    if (self) return { ok: false, message: ADMIN_MESSAGES.selfRole };
    if (target.role === 'ADMIN' && adminCount <= 1)
      return { ok: false, message: ADMIN_MESSAGES.lastAdmin };
  }
  return { ok: true };
}
