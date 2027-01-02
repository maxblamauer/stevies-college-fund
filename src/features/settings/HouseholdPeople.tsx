import { LockedButton } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { useCallback, useEffect, useState } from 'react';
import { Timestamp, collection, deleteDoc, doc, getDocs, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDialogs } from '../../components/ui/dialogContext';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { RowActions } from '../../components/ui/RowActions';
import { SectionHead } from '../../components/ui/SectionHead';
import { INVITE_DAYS, inviteLink, looksLikeEmail, newInviteToken, normalEmail } from '../../lib/invites';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { MEMBER_ROLES, ROLE_HINT, ROLE_LABEL, asRole, canManage, canRemove, roleOf, type MemberRole, type Role } from '../../lib/roles';
import { sharingOffInDemo } from '../../lib/demo';
import { type SettingsProps } from './shared';

interface Member { id: string; name: string; email: string; joinedAt: Date | null; role: Role }
interface PendingInvite { token: string; email: string; expiresAt: Date; role: MemberRole }

const ROLE_OPTIONS = MEMBER_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));

const day = (d: Date) => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Settings › People & account › People: who's in the household, their roles, and the invites not yet used.
 * The owner and admins invite someone by email and role (a link only that Google account can use, for
 * 7 days), change roles and remove people; only the owner hands ownership on; anyone else can leave.
 * What each role can do is in lib/roles.ts, and the security rules enforce it (firestore.rules).
 */
export function HouseholdPeople({ householdId, householdName, userId, userName, ownerId, role, onOwnerChange, onLeaveHousehold }: SettingsProps) {
  const dialogs = useDialogs();
  const isOwner = role === 'owner';
  const manager = canManage(role);
  const [inviteRole, setInviteRole] = useState<MemberRole>('member');
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [managing, setManagingState] = useState<Member | null>(null);
  /** The role picked in a person's modal: saved only with Save (Owner hands the household on) */
  const [roleDraft, setRoleDraft] = useState<Role>('member');
  const setManaging = (m: Member | null) => { setManagingState(m); if (m) setRoleDraft(m.role); };
  const [managingInvite, setManagingInvite] = useState<PendingInvite | null>(null);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** The invite just made, shown with its link to send */
  const [made, setMade] = useState<PendingInvite | null>(null);

  const load = useCallback(async () => {
    const snap = await getDocs(collection(db, 'households', householdId, 'members'));
    const list = snap.docs.map((d) => ({
      id: d.id,
      name: (d.get('name') as string) || (d.get('email') as string) || 'Someone',
      email: (d.get('email') as string) || '',
      joinedAt: d.get('joinedAt')?.toDate?.() ?? null,
      role: roleOf(d.id, ownerId, d.get('role')),
    }));
    // The owner first, then by when they joined
    list.sort((a, b) => (a.id === ownerId ? -1 : b.id === ownerId ? 1 : (a.joinedAt?.getTime() ?? 0) - (b.joinedAt?.getTime() ?? 0)));
    setMembers(list);
    const inv = await getDocs(query(collection(db, 'householdInvites'), where('householdId', '==', householdId)));
    setInvites(inv.docs
      .map((d) => ({ token: d.id, email: d.get('email') as string, expiresAt: d.get('expiresAt')?.toDate?.() as Date, role: asRole(d.get('role')) }))
      .filter((i) => i.expiresAt && i.expiresAt.getTime() > Date.now()));
  }, [householdId, ownerId]);

  useEffect(() => { load().catch((err) => console.error('Load people error:', err)); }, [load]);

  const openInvite = () => { setEmail(''); setInviteRole('member'); setError(''); setMade(null); setInviting(true); };

  const createInvite = async () => {
    const to = normalEmail(email);
    if (!looksLikeEmail(to)) { setError('Enter their email address, like name@example.com'); return; }
    if (members.some((m) => normalEmail(m.email) === to)) { setError('They’re already in the household.'); return; }
    if (sharingOffInDemo(dialogs.notify)) return;
    setBusy(true);
    setError('');
    try {
      const token = newInviteToken();
      const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000 - 60_000); // a minute inside the rules' limit
      await setDoc(doc(db, 'householdInvites', token), {
        householdId, householdName, email: to, role: inviteRole, invitedBy: userId, invitedByName: userName || 'Someone',
        createdAt: Timestamp.now(), expiresAt: Timestamp.fromDate(expiresAt),
      });
      setMade({ token, email: to, expiresAt, role: inviteRole });
      void load();
    } catch (err) {
      console.error('Invite error:', err);
      setError('Couldn’t make the invite. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async (inv: PendingInvite) => {
    await navigator.clipboard.writeText(inviteLink(inv.token));
    dialogs.notify('Invite link copied');
  };

  /** The phone's share sheet (Messages, Mail…) where there is one, else copy */
  const shareLink = async (inv: PendingInvite) => {
    const url = inviteLink(inv.token);
    if (navigator.share) {
      try { await navigator.share({ title: `Join ${householdName}`, text: `Join ${householdName} on Stevies College Fund. Sign in with ${inv.email}.`, url }); } catch { /* closed */ }
    } else {
      await copyLink(inv);
    }
  };

  const cancelInvite = async (inv: PendingInvite) => {
    if (sharingOffInDemo(dialogs.notify)) return;
    // The style guide's order: close this modal, then confirm (never one modal on another)
    setManagingInvite(null);
    if (!await dialogs.confirm({ title: `Cancel the invite for ${inv.email}?`, body: `The link for ${inv.email} will stop working. You can invite them again later.`, confirmLabel: 'Cancel invite', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'householdInvites', inv.token));
      dialogs.notify('Invite cancelled');
      void load();
    } catch (err) {
      console.error('Cancel invite error:', err);
      dialogs.notify('Couldn’t cancel the invite. Try again.');
    }
  };

  const removeMember = async (m: Member) => {
    if (sharingOffInDemo(dialogs.notify)) return;
    setManaging(null);
    if (!await dialogs.confirm({
      title: `Remove ${m.name}?`,
      body: `${m.name} won’t be able to see or change anything in ${householdName}. Nothing in the household is deleted. You can invite them again later.`,
      confirmLabel: 'Remove', destructive: true,
    })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'members', m.id));
      dialogs.notify(`${m.name} removed`);
      void load();
    } catch (err) {
      console.error('Remove member error:', err);
      dialogs.notify('Couldn’t remove them. Try again.');
    }
  };

  /** Save in a person's modal: nothing changed closes it; Owner asks first (makeOwner); any other role is saved */
  const saveRole = async (m: Member) => {
    const next = roleDraft;
    if (next === m.role) { setManaging(null); return; }
    if (next === 'owner') { await makeOwner(m); return; }
    if (sharingOffInDemo(dialogs.notify)) return;
    setManaging(null);
    try {
      await updateDoc(doc(db, 'households', householdId, 'members', m.id), { role: next });
      dialogs.notify(`${m.name} is now ${next === 'admin' ? 'an' : 'a'} ${ROLE_LABEL[next]}`);
      void load();
    } catch (err) {
      console.error('Change role error:', err);
      dialogs.notify('Couldn’t change their role. Try again.');
    }
  };

  const makeOwner = async (m: Member) => {
    if (sharingOffInDemo(dialogs.notify)) return;
    setManaging(null);
    if (!await dialogs.confirm({
      title: `Make ${m.name} the owner?`,
      body: `${m.name} will own ${householdName}, and be the only one who can make someone else the owner. You’ll stay in it as an admin, but can’t undo this yourself.`,
      confirmLabel: 'Make owner',
    })) return;
    try {
      // In one step: they own it, and you stay on as an admin
      const batch = writeBatch(db);
      batch.update(doc(db, 'households', householdId), { ownerId: m.id });
      batch.update(doc(db, 'households', householdId, 'members', userId), { role: 'admin' });
      await batch.commit();
      onOwnerChange(m.id);
      dialogs.notify(`${m.name} is now the owner`);
    } catch (err) {
      console.error('Make owner error:', err);
      dialogs.notify('Couldn’t change the owner. Try again.');
    }
  };

  const leave = async () => {
    if (sharingOffInDemo(dialogs.notify)) return;
    setManaging(null);
    if (!await dialogs.confirm({
      title: `Leave ${householdName}?`,
      body: 'You won’t be able to see or change anything in it. Its data stays for everyone else. To come back, ask the owner or an admin for a new invite.',
      confirmLabel: 'Leave', destructive: true,
    })) return;
    await onLeaveHousehold();
  };

  const roleText = (m: Member) => ROLE_LABEL[m.role];
  /** Whether you get a Manage button on someone: yourself to leave (not the owner), others if you manage people */
  /** Whether you can change someone's role: the owner and admins, for anyone but themselves and the owner */
  const editable = (m: Member) => manager && m.id !== userId && m.role !== 'owner';
  const canOpen = (m: Member) => (m.id === userId ? !isOwner : manager && m.role !== 'owner');

  return (
    <>
      <SectionHead
        title="People"
        hint={manager
          ? 'Everyone here sees the same cards, statements, purchases and pay. Invite someone by their email: only that Google account can use the link. Their role decides what they can change.'
          : `Everyone here sees the same cards, statements, purchases and pay. You’re a ${ROLE_LABEL[role]}. ${ROLE_HINT[role]}. The owner and admins invite and remove people.`}
        action={manager && <button type="button" className="btn btn-sm section-head-action" onClick={openInvite}>Invite someone</button>}
      />
      <div className="table-wrapper">
        <table className="data-table people-table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const open = canOpen(m);
              return (
                <tr key={m.id}>
                  <td className="primary-cell"><strong>{m.name}</strong>{m.id === userId && <span className="people-you"> (you)</span>}</td>
                  <td className="meta-cell">{m.email}</td>
                  <td className="meta2-cell">{roleText(m)}</td>
                  <td className="actions-cell">
                    {open && (
                      <RowActions title={m.name} actions={[{ label: 'Manage', onSelect: () => setManaging(m) }]}>
                        <button type="button" className="btn btn-xs" onClick={() => setManaging(m)}>Manage</button>
                      </RowActions>
                    )}
                  </td>
                </tr>
              );
            })}
            {invites.map((inv) => (
              <tr key={inv.token}>
                <td className="primary-cell"><strong>{inv.email}</strong></td>
                <td className="meta-cell">Invited</td>
                <td className="meta2-cell">{ROLE_LABEL[inv.role]} · until {day(inv.expiresAt)}</td>
                <td className="actions-cell">
                  {manager && (
                    <RowActions title={inv.email} actions={[{ label: 'Manage', onSelect: () => setManagingInvite(inv) }]}>
                      <button type="button" className="btn btn-xs" onClick={() => setManagingInvite(inv)}>Manage</button>
                    </RowActions>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Invite someone: their email, then the link to send */}
      <Modal
        open={inviting}
        onClose={() => setInviting(false)}
        title={made ? 'Send this link' : 'Invite someone'}
        description={made
          ? `Only ${made.email} can use it, signed in with Google, to join as ${made.role === 'admin' ? 'an' : 'a'} ${ROLE_LABEL[made.role]}. It works once, until ${day(made.expiresAt)}.`
          : 'They’ll get a link that only works for this email, signed in with Google, for 7 days.'}
        closeOnBackdropClick={!email}
      >
        <ModalBodyPanel>
          {made ? (
            <div className="invite-link-box">
              <code className="invite-link">{inviteLink(made.token)}</code>
            </div>
          ) : (
            <div className="edit-card-panel-fields">
              <label className="edit-card-field">
                <span className="edit-card-field-label">Their email</span>
                <input
                  type="email" className="text-input" autoComplete="off" inputMode="email" placeholder="name@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void createInvite(); }}
                />
                <span className="hint">The Google account they’ll sign in with.</span>
              </label>
              <div className="edit-card-field">
                <span className="edit-card-field-label">Role</span>
                <FilterSelect value={inviteRole} onChange={(v) => setInviteRole(asRole(v))} options={ROLE_OPTIONS} ariaLabel="Role" />
                <span className="hint">{ROLE_HINT[inviteRole]}.</span>
              </div>
            </div>
          )}
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {made ? (
            <>
              <button type="button" className="btn" onClick={() => setInviting(false)}>Done</button>
              <button type="button" className="btn" onClick={() => void copyLink(made)}>Copy link</button>
              <button type="button" className="btn btn-save" onClick={() => void shareLink(made)}>Share</button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => setInviting(false)}>Cancel</button>
              {DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn">Make invite link</LockedButton> : <button type="button" className="btn btn-save" onClick={() => void createInvite()} disabled={busy}>{busy ? 'Making…' : 'Make invite link'}</button>}
            </>
          )}
        </div>
        {error && <p className="login-error edit-card-panel-error">{error}</p>}
      </Modal>

      {/* A person: the owner and admins change their role or remove them, the owner can hand ownership on; you can leave */}
      <Modal
        open={managing !== null}
        onClose={() => setManaging(null)}
        title={managing?.name ?? ''}
        description={managing ? `${roleText(managing)}. ${ROLE_HINT[managing.role]}.` : ''}
      >
        {managing && (
          <ModalBodyPanel>
            {editable(managing) && (
              <div className="edit-card-panel-fields people-role-field">
                <div className="edit-card-field">
                  <span className="edit-card-field-label">Role</span>
                  <FilterSelect
                    value={roleDraft}
                    onChange={(v) => setRoleDraft(v === 'owner' ? 'owner' : asRole(v))}
                    options={isOwner ? [{ value: 'owner', label: ROLE_LABEL.owner }, ...ROLE_OPTIONS] : ROLE_OPTIONS}
                    ariaLabel="Role"
                  />
                  <span className="hint">{roleDraft === 'owner' ? `${managing.name} will own the household; you’ll stay on as an admin.` : `${ROLE_HINT[roleDraft]}.`}</span>
                </div>
              </div>
            )}
            <dl className="modal-facts">
              <div><dt>Email</dt><dd>{managing.email}</dd></div>
              {managing.joinedAt && <div><dt>Joined</dt><dd>{day(managing.joinedAt)}</dd></div>}
            </dl>
          </ModalBodyPanel>
        )}
        {/* A form: Remove · Cancel · Save. Your own row (to leave) has nothing to save: Leave household · Close */}
        <div className="edit-card-panel-actions">
          {managing && managing.id !== userId && canRemove(role, managing.role) && (DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn btn-remove">Remove</LockedButton> : <button type="button" className="btn btn-remove" onClick={() => void removeMember(managing)}>Remove</button>)}
          {managing && managing.id === userId && (DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn btn-remove">Leave household</LockedButton> : <button type="button" className="btn btn-remove" onClick={() => void leave()}>Leave household</button>)}
          {managing && editable(managing) ? (
            <>
              <button type="button" className="btn" onClick={() => setManaging(null)}>Cancel</button>
              {DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn">Save</LockedButton> : <button type="button" className="btn btn-save" onClick={() => void saveRole(managing)}>Save</button>}
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setManaging(null)}>Close</button>
          )}
        </div>
      </Modal>

      {/* An invite not yet used: send the link again, or cancel it */}
      <Modal
        open={managingInvite !== null}
        onClose={() => setManagingInvite(null)}
        title={managingInvite?.email ?? ''}
        description={managingInvite ? `Invited as ${managingInvite.role === 'admin' ? 'an' : 'a'} ${ROLE_LABEL[managingInvite.role]}. The link works once, until ${day(managingInvite.expiresAt)}.` : ''}
      >
        {managingInvite && (
          <ModalBodyPanel>
            <div className="invite-link-box"><code className="invite-link">{inviteLink(managingInvite.token)}</code></div>
          </ModalBodyPanel>
        )}
        <div className="edit-card-panel-actions">
          {managingInvite && (DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn btn-remove">Cancel invite</LockedButton> : <button type="button" className="btn btn-remove" onClick={() => void cancelInvite(managingInvite)}>Cancel invite</button>)}
          {managingInvite && <button type="button" className="btn" onClick={() => void copyLink(managingInvite)}>Copy link</button>}
          {managingInvite && <button type="button" className="btn btn-save" onClick={() => void shareLink(managingInvite)}>Share</button>}
        </div>
      </Modal>
    </>
  );
}
