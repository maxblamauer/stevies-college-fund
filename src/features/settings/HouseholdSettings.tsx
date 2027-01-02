import { DemoLock, DemoLockField, LockedButton, LockedValue } from '../../components/ui/Locked';
import { ROLE_LOCK } from '../../lib/locks';
import { useState } from 'react';
import { useDialogs } from '../../components/ui/dialogContext';
import { asMonthBasis } from '../../lib/spendingMonth';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { AppearanceSettings } from './AppearanceSettings';

import { type SettingsProps } from './shared';
import { SectionHead } from '../../components/ui/SectionHead';
import { canSetUp } from '../../lib/roles';



export function HouseholdSettings(props: SettingsProps) {
  const { excludeReimbursed, onExcludeReimbursedChange, availableYears, closedYears, onYearClosedChange, monthBasis, onMonthBasisChange, role } = props;
  const setUp = canSetUp(role);
  const dialogs = useDialogs();
  const [yearBusy, setYearBusy] = useState<string | null>(null);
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
                    {!setUp ? <LockedValue reason={ROLE_LOCK}>{monthBasis === 'paid' ? 'Month paid' : 'Month spent'}</LockedValue> : (
                    <DemoLockField><FilterSelect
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
                    /></DemoLockField>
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
                            {!setUp && <LockedButton reason={ROLE_LOCK} className="btn btn-xs">{closed ? 'Reopen' : 'Close year'}</LockedButton>}
                            {setUp && <DemoLock><button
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
                            </button></DemoLock>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
    </>
  );
}
