import { useState } from 'react';
import { useDialogs } from '../ui/dialogContext';
import { asMonthBasis } from '../../lib/spendingMonth';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';
import { FilterSelect } from '../ui/FilterSelect';
import { ThemeSettings } from '../ThemeSettings';

import { type SettingsProps } from './shared';
import { SectionHead } from '../ui/SectionHead';



export function HouseholdSettings({ householdId, excludeReimbursed, onExcludeReimbursedChange, availableYears, closedYears, onYearClosedChange, monthBasis, onMonthBasisChange, householdName, inviteCode, onLogout, onDeleteAccount, userName }: SettingsProps) {
  const dialogs = useDialogs();
  const [yearBusy, setYearBusy] = useState<string | null>(null);
  /** Delete account: count the household first, so the confirm can warn when others share it */
  const askDeleteAccount = async () => {
    let members = 0;
    try { members = householdId ? (await getDocs(collection(db, 'households', householdId, 'members'))).size : 0; } catch { /* the warning is extra; go on without it */ }
    const ok = await dialogs.confirm({
      title: 'Delete account',
      body: (
        <>
          This permanently removes all your household data, statements, transactions and settings. It can’t be undone.
          {members > 1 && <><br /><br /><strong>Your household has {members} members.</strong> Deleting removes the shared data for everyone in it.</>}
        </>
      ),
      confirmLabel: 'Delete account',
      destructive: true,
    });
    if (ok) onDeleteAccount();
  };

  return (
    <>
          <ThemeSettings />

          {/* Preferences */}
          <SectionHead title="Preferences" />
          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>Exclude reimbursed</strong></td>
                  <td className="mapping-cell-meta">Count only what you paid, not money paid back.</td>
                  <td className="mapping-cell-actions">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={excludeReimbursed} onChange={(e) => { onExcludeReimbursedChange(e.target.checked); dialogs.notify(e.target.checked ? 'Reimbursed purchases left out' : 'Reimbursed purchases counted'); }} />
                      <span className="fixed-expense-toggle-track" />
                    </label>
                  </td>
                </tr>
                <tr>
                  <td className="mapping-cell-primary"><strong>Statement month</strong></td>
                  <td className="mapping-cell-meta">The month a statement counts toward. Dec 4 – Jan 3 is December if spent, January if paid.</td>
                  <td className="mapping-cell-actions">
                    <FilterSelect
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
                <table className="transactions-table fixed-expenses-table">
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
                          <td className="mapping-cell-primary"><strong>{year}</strong></td>
                          <td className="mapping-cell-meta">{closed ? 'Closed' : 'Open'}</td>
                          <td className="mapping-cell-actions">
                            <button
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
                            </button>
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
          <SectionHead title="Account" hint={<>Signed in as {userName}.</>} />

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>Household</strong></td>
                  <td className="mapping-cell-meta">{householdName}</td>
                  <td className="mapping-cell-actions"></td>
                </tr>
                {inviteCode && (
                  <tr>
                    <td className="mapping-cell-primary"><strong>Invite code</strong></td>
                    <td className="mapping-cell-meta">{inviteCode}</td>
                    <td className="mapping-cell-actions">
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          navigator.clipboard.writeText(inviteCode);
                          dialogs.notify('Invite code copied');
                        }}
                      >
                        Copy
                      </button>
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="mapping-cell-primary"><strong>Sign out</strong></td>
                  <td className="mapping-cell-meta"></td>
                  <td className="mapping-cell-actions">
                    <button type="button" className="btn btn-xs" onClick={onLogout}>
                      Sign out
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Delete Account — always at the very bottom */}
          <div className="danger-card">
            <h3 className="danger-card-title">Delete account</h3>
            <p className="danger-card-desc">
              Permanently delete your account and its data. This can't be undone.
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
