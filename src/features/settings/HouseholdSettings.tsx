import { useState } from 'react';
import { useDialogs } from '../../components/ui/dialogContext';
import { asMonthBasis } from '../../lib/spendingMonth';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { AppearanceSettings } from './AppearanceSettings';
import { HouseholdPeople } from './HouseholdPeople';

import { type SettingsProps } from './shared';
import { SectionHead } from '../../components/ui/SectionHead';
import { canManage, canSetUp } from '../../lib/roles';
import { sharingOffInDemo } from '../../lib/demo';



export function HouseholdSettings(props: SettingsProps) {
  const { householdId, excludeReimbursed, onExcludeReimbursedChange, availableYears, closedYears, onYearClosedChange, monthBasis, onMonthBasisChange, householdName, onLogout, onDeleteAccount, onDeleteHousehold, userName, userId, ownerId, role } = props;
  const setUp = canSetUp(role);
  const dialogs = useDialogs();
  const [yearBusy, setYearBusy] = useState<string | null>(null);
  /** Delete account: the owner's takes the household with it; anyone else's just takes them out of it */
  const askDeleteAccount = async () => {
    if (sharingOffInDemo(dialogs.notify)) return;
    const isOwner = ownerId === userId;
    let members = 0;
    try { members = householdId ? (await getDocs(collection(db, 'households', householdId, 'members'))).size : 0; } catch { /* the warning is extra; go on without it */ }
    const ok = await dialogs.confirm({
      title: 'Delete account',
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
  /** Delete household: the owner or an admin; everyone in it is taken out, and the sign-ins stay */
  const askDeleteHousehold = async () => {
    if (sharingOffInDemo(dialogs.notify)) return;
    const ok = await dialogs.confirm({
      title: `Delete ${householdName}?`,
      body: <>Permanently deletes {householdName} with all its statements, purchases and settings, and takes everyone out of it. It can’t be undone.</>,
      confirmLabel: 'Delete household',
      destructive: true,
    });
    if (ok) await onDeleteHousehold();
  };

  return (
    <>
          <AppearanceSettings />

          {/* Preferences */}
          <SectionHead title="Preferences" />
          <div className="table-wrapper">
            <table className="data-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="primary-cell"><strong>Exclude reimbursed</strong></td>
                  <td className="meta-cell">Count only what you paid, not money paid back.</td>
                  <td className="actions-cell">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={excludeReimbursed} onChange={(e) => { onExcludeReimbursedChange(e.target.checked); dialogs.notify(e.target.checked ? 'Reimbursed purchases left out' : 'Reimbursed purchases counted'); }} />
                      <span className="fixed-expense-toggle-track" />
                    </label>
                  </td>
                </tr>
                <tr>
                  <td className="primary-cell"><strong>Statement month</strong></td>
                  <td className="meta-cell">The month a statement counts toward. Dec 4 – Jan 3 is December if spent, January if paid.</td>
                  <td className="actions-cell">
                    {!setUp ? <span className="meta-cell">{monthBasis === 'paid' ? 'Month paid' : 'Month spent'}</span> : (
                    <FilterSelect
                      compact
                      value={monthBasis}
                      onChange={(v) => {
                        onMonthBasisChange(asMonthBasis(v)).then(() => dialogs.notify(v === 'paid' ? 'Statements count toward the month paid' : 'Statements count toward the month spent')).catch((err) => {
                          console.error('Failed to save statement month setting:', err);
                          dialogs.notify('Couldn’t save that. Try again.');
                        });
                      }}
                      options={[
                        { value: 'spent', label: 'Month spent' },
                        { value: 'paid', label: 'Month paid' },
                      ]}
                    />
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Year-end Section */}
          {availableYears.length > 0 && (
            <>
              <SectionHead title="Year-end" hint="Closed years are read-only. You can reopen one any time." />
              <div className="table-wrapper">
                <table className="data-table fixed-expenses-table">
                  <thead>
                    <tr>
                      <th>Year</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {availableYears.map((year) => {
                      const closed = closedYears.includes(year);
                      return (
                        <tr key={year}>
                          <td className="primary-cell"><strong>{year}</strong></td>
                          <td className="meta-cell">{closed ? 'Closed' : 'Open'}</td>
                          <td className="actions-cell">
                            {setUp && <button
                              type="button"
                              className="btn btn-xs"
                              disabled={yearBusy === year}
                              onClick={async () => {
                                setYearBusy(year);
                                try {
                                  await onYearClosedChange(year, !closed);
                                  dialogs.notify(closed ? `${year} reopened` : `${year} closed. Its transactions are read-only`);
                                } catch (err) {
                                  console.error('Failed to update year:', err);
                                  dialogs.notify('Couldn’t change that year. Try again.');
                                } finally {
                                  setYearBusy(null);
                                }
                              }}
                            >
                              {closed ? 'Reopen' : 'Close year'}
                            </button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Account Section */}
          <HouseholdPeople {...props} />

          <SectionHead title="Account" hint={<>Signed in as {userName}.</>} />

          <div className="table-wrapper">
            <table className="data-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="primary-cell"><strong>Household</strong></td>
                  <td className="meta-cell">{householdName}</td>
                  <td className="actions-cell"></td>
                </tr>
                <tr>
                  <td className="primary-cell"><strong>Sign out</strong></td>
                  <td className="meta-cell"></td>
                  <td className="actions-cell">
                    <button type="button" className="btn btn-xs" onClick={onLogout}>
                      Sign out
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Delete household: the owner or an admin */}
          {canManage(role) && (
            <div className="danger-card">
              <h3 className="danger-card-title">Delete household</h3>
              <p className="danger-card-desc">
                Permanently delete {householdName} with all its data, and take everyone out of it. Sign-ins stay. This can’t be undone.
              </p>
              <div className="danger-card-actions">
                <button type="button" className="btn btn-xs btn-remove" onClick={() => void askDeleteHousehold()}>
                  Delete household
                </button>
              </div>
            </div>
          )}

          {/* Delete Account — always at the very bottom */}
          <div className="danger-card">
            <h3 className="danger-card-title">Delete account</h3>
            <p className="danger-card-desc">
              {ownerId === userId
                ? 'Permanently delete your sign-in and the household you own, with all its data. This can’t be undone.'
                : 'Delete your sign-in and leave the household. Its data stays for everyone else.'}
            </p>
            <div className="danger-card-actions">
              <button type="button" className="btn btn-xs btn-remove" onClick={() => void askDeleteAccount()}>
                Delete account
              </button>
            </div>
          </div>


    </>
  );
}
