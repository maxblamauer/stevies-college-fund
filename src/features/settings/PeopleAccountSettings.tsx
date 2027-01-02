import { LockedButton } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDialogs } from '../../components/ui/dialogContext';
import { SectionHead } from '../../components/ui/SectionHead';
import { canManage } from '../../lib/roles';
import { sharingOffInDemo } from '../../lib/demo';
import { HouseholdPeople } from './HouseholdPeople';
import { type SettingsProps } from './shared';

/**
 * Settings › People & account: who's in the household (People), your own sign-in, and at the bottom one
 * Delete card with a row for each thing you're allowed to delete (the household for the owner and admins,
 * your account for everyone). Each row's quiet Delete asks with confirm() before anything goes.
 */
export function PeopleAccountSettings(props: SettingsProps) {
  const { householdId, householdName, userId, userEmail, ownerId, role, onLogout, onDeleteAccount, onDeleteHousehold } = props;
  const dialogs = useDialogs();
  const isOwner = ownerId === userId;

  /** Your account: the owner's takes the household with it; anyone else's just takes them out of it */
  const askDeleteAccount = async () => {
    if (sharingOffInDemo(dialogs.notify)) return;
    let members = 0;
    try { members = householdId ? (await getDocs(collection(db, 'households', householdId, 'members'))).size : 0; } catch { /* the warning is extra; go on without it */ }
    const ok = await dialogs.confirm({
      title: 'Delete your account?',
      body: isOwner ? (
        <>
          You own {householdName}, so this permanently deletes it with all its statements, purchases and settings. It can’t be undone.
          {members > 1 && <><br /><br /><strong>{members} people share it.</strong> To keep it for them, make someone else the owner first (People › Manage).</>}
        </>
      ) : (
        <>Deletes your sign-in and takes you out of {householdName}. Its data stays for everyone else.</>
      ),
      confirmLabel: 'Delete account',
      destructive: true,
    });
    if (ok) onDeleteAccount();
  };

  /** The household: the owner or an admin; everyone in it is taken out, and the sign-ins stay */
  const askDeleteHousehold = async () => {
    if (sharingOffInDemo(dialogs.notify)) return;
    const ok = await dialogs.confirm({
      title: `Delete ${householdName}?`,
      body: <>Permanently deletes {householdName} with all its statements, purchases and settings, and takes everyone out of it. Their sign-ins stay. It can’t be undone.</>,
      confirmLabel: 'Delete household',
      destructive: true,
    });
    if (ok) await onDeleteHousehold();
  };

  return (
    <>
      <HouseholdPeople {...props} />

      <SectionHead title="Your account" />
      <div className="table-wrapper">
        <table className="data-table fixed-expenses-table">
          <thead>
            <tr><th>Setting</th><th>Value</th><th></th></tr>
          </thead>
          <tbody>
            <tr>
              <td className="primary-cell"><strong>Signed in as</strong></td>
              <td className="meta-cell">{userEmail}</td>
              <td className="actions-cell"></td>
            </tr>
            <tr>
              <td className="primary-cell"><strong>Household</strong></td>
              <td className="meta-cell">{householdName}</td>
              <td className="actions-cell"></td>
            </tr>
            <tr>
              <td className="primary-cell"><strong>Sign out</strong></td>
              <td className="meta-cell"></td>
              <td className="actions-cell">
                <button type="button" className="btn btn-xs" onClick={onLogout}>Sign out</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Delete: always last on the page; only the rows you can use */}
      <section className="danger-card" aria-labelledby="danger-card-title">
        <h3 className="danger-card-title" id="danger-card-title">Delete</h3>
        <ul className="danger-rows">
          {canManage(role) && (
            <li className="danger-row">
              <div className="danger-row-text">
                <strong>Delete {householdName}</strong>
                <span>Everything in it, for everyone. Can’t be undone.</span>
              </div>
              {DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn btn-xs btn-remove">Delete</LockedButton> : <button type="button" className="btn btn-xs btn-remove" onClick={() => void askDeleteHousehold()}>Delete</button>}
            </li>
          )}
          <li className="danger-row">
            <div className="danger-row-text">
              <strong>Delete your account</strong>
              <span>{isOwner ? `Your sign-in. You own ${householdName}, so it goes too.` : `Your sign-in. ${householdName} stays for the others.`}</span>
            </div>
            {DEMO_LOCK ? <LockedButton reason={DEMO_LOCK.sharing} className="btn btn-xs btn-remove">Delete</LockedButton> : <button type="button" className="btn btn-xs btn-remove" onClick={() => void askDeleteAccount()}>Delete</button>}
          </li>
        </ul>
      </section>
    </>
  );
}
