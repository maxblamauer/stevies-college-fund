import { describe, expect, it } from 'vitest';
import { asRole, canManage, canRemove, canSetUp, roleOf } from './roles';

describe('roles', () => {
  it('treats a missing or unknown role as member, and the owner as owner whatever their role says', () => {
    expect(asRole(undefined)).toBe('member');
    expect(asRole('superuser')).toBe('member');
    expect(asRole('user')).toBe('user');
    expect(roleOf('me', 'me', 'user')).toBe('owner');
    expect(roleOf('me', 'someone', 'admin')).toBe('admin');
    expect(roleOf('', '', 'admin')).toBe('admin');
  });

  it('lets the owner and admins manage people, and everyone but users change settings', () => {
    expect([canManage('owner'), canManage('admin'), canManage('member'), canManage('user')]).toEqual([true, true, false, false]);
    expect([canSetUp('owner'), canSetUp('admin'), canSetUp('member'), canSetUp('user')]).toEqual([true, true, true, false]);
  });

  it('never removes the owner, and only the owner removes an admin', () => {
    expect(canRemove('admin', 'owner')).toBe(false);
    expect(canRemove('owner', 'admin')).toBe(true);
    expect(canRemove('admin', 'admin')).toBe(false);
    expect(canRemove('admin', 'user')).toBe(true);
    expect(canRemove('member', 'user')).toBe(false);
  });
});
