import { STAMP_ORDER_FLOW, STAMP_ORDER_STATUSES } from '@vc/shared';
import {
  ADMIN_MESSAGES,
  canMoveStampOrder,
  checkUserChange,
} from './admin-rules.js';

describe('stamp order flow', () => {
  it('allows exactly the moves in STAMP_ORDER_FLOW (setting the same status again is refused)', () => {
    for (const from of STAMP_ORDER_STATUSES)
      for (const to of STAMP_ORDER_STATUSES)
        expect(canMoveStampOrder(from, to)).toBe(
          STAMP_ORDER_FLOW[from].includes(to),
        );
    expect(canMoveStampOrder('CONFIRMED', 'CONFIRMED')).toBe(false);
  });

  it('spot checks', () => {
    expect(canMoveStampOrder('NEW', 'CONFIRMED')).toBe(true);
    expect(canMoveStampOrder('NEW', 'READY')).toBe(false);
    expect(canMoveStampOrder('READY', 'CANCELLED')).toBe(true);
    expect(canMoveStampOrder('DELIVERED', 'CANCELLED')).toBe(false);
    expect(canMoveStampOrder('CANCELLED', 'NEW')).toBe(false);
    expect(ADMIN_MESSAGES.stampFlow('NEW', 'READY')).toBe(
      'A new order cannot be moved to ready. Next allowed: confirmed or cancelled.',
    );
    expect(ADMIN_MESSAGES.stampFlow('DELIVERED', 'NEW')).toBe(
      'This order is already delivered and cannot be changed.',
    );
  });
});

describe('checkUserChange (self and last-admin rules)', () => {
  const admin = { id: 'a1', role: 'ADMIN' as const };
  const staff = { id: 's1', role: 'STAFF' as const };

  it('never lets you change your own role or delete yourself', () => {
    expect(
      checkUserChange({
        actorId: 'a1',
        target: admin,
        change: { kind: 'update', role: 'STAFF' },
        adminCount: 3,
      }),
    ).toEqual({ ok: false, message: ADMIN_MESSAGES.selfRole });
    expect(
      checkUserChange({
        actorId: 'a1',
        target: admin,
        change: { kind: 'delete' },
        adminCount: 3,
      }),
    ).toEqual({ ok: false, message: ADMIN_MESSAGES.selfDelete });
  });

  it('lets you reset your own password or "set" your own unchanged role', () => {
    expect(
      checkUserChange({
        actorId: 'a1',
        target: admin,
        change: { kind: 'update' },
        adminCount: 1,
      }).ok,
    ).toBe(true);
    expect(
      checkUserChange({
        actorId: 'a1',
        target: admin,
        change: { kind: 'update', role: 'ADMIN' },
        adminCount: 1,
      }).ok,
    ).toBe(true);
  });

  it('protects the last ADMIN from demotion and deletion', () => {
    expect(
      checkUserChange({
        actorId: 'x',
        target: admin,
        change: { kind: 'update', role: 'STAFF' },
        adminCount: 1,
      }),
    ).toEqual({ ok: false, message: ADMIN_MESSAGES.lastAdmin });
    expect(
      checkUserChange({
        actorId: 'x',
        target: admin,
        change: { kind: 'delete' },
        adminCount: 1,
      }),
    ).toEqual({ ok: false, message: ADMIN_MESSAGES.lastAdmin });
    expect(
      checkUserChange({
        actorId: 'x',
        target: admin,
        change: { kind: 'delete' },
        adminCount: 2,
      }).ok,
    ).toBe(true);
  });

  it('staff accounts can be promoted, demoted and deleted by another admin', () => {
    expect(
      checkUserChange({
        actorId: 'a1',
        target: staff,
        change: { kind: 'update', role: 'ADMIN' },
        adminCount: 1,
      }).ok,
    ).toBe(true);
    expect(
      checkUserChange({
        actorId: 'a1',
        target: staff,
        change: { kind: 'delete' },
        adminCount: 1,
      }).ok,
    ).toBe(true);
  });
});
