/**
 * Who can do what in a household. The owner is one person (the household's ownerId, or its creator);
 * everyone else has a role on their membership, and no role means member. The security rules enforce
 * the same (firestore.rules); this only decides what the app offers.
 */
export type MemberRole = 'admin' | 'member' | 'user';
export type Role = 'owner' | MemberRole;

export const MEMBER_ROLES: MemberRole[] = ['admin', 'member', 'user'];

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', user: 'User' };

/** What each role can do, in a line */
export const ROLE_HINT: Record<Role, string> = {
  owner: 'Everything, and can make someone else the owner',
  admin: 'Invites and removes people, changes roles, can delete the household',
  member: 'Uses the app and changes its settings',
  user: 'Uses the app: statements and purchases. Can’t change settings',
};

/** A membership's role; anything missing or unknown is a member */
export function asRole(value: unknown): MemberRole {
  return value === 'admin' || value === 'user' ? value : 'member';
}

/** Someone's role, given who owns the household */
export function roleOf(uid: string, ownerId: string, memberRole: unknown): Role {
  return uid && uid === ownerId ? 'owner' : asRole(memberRole);
}

/** Invites, removes people, changes roles, deletes the household */
export const canManage = (role: Role) => role === 'owner' || role === 'admin';
/** Changes the household's settings */
export const canSetUp = (role: Role) => role !== 'user';
/** Whether someone with `role` may remove someone whose role is `theirs`: never the owner, and admins only by the owner */
export const canRemove = (role: Role, theirs: Role) =>
  theirs !== 'owner' && (role === 'owner' || (role === 'admin' && theirs !== 'admin'));
