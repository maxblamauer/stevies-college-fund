import { useEffect, useState } from 'react';
import { useDialogs } from '../ui/dialogContext';
import { asMonthBasis } from '../../lib/spendingMonth';
import { collection, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import { FilterSelect } from '../ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../ui/Modal';
import { ThemeSettings } from '../ThemeSettings';
import { EmailSettings } from './EmailSettings';

import { summaryErrorText, type SettingsProps } from './shared';



export function HouseholdSettings({ householdId, blurAmounts, onBlurAmountsChange, excludeReimbursed, onExcludeReimbursedChange, availableYears, selectedYear, onYearChange, closedYears, onYearClosedChange, monthBasis, onMonthBasisChange, householdName, inviteCode, onLogout, onDeleteAccount, userName }: SettingsProps) {
  const dialogs = useDialogs();
  const [summaryTest, setSummaryTest] = useState<{ state: 'idle' | 'sending' | 'sent' | 'error'; message?: string }>({ state: 'idle' });
  const [summaryPreview, setSummaryPreview] = useState<{ open: boolean; data?: { subject: string; html: string }; error?: string }>({ open: false });
  const openSummaryPreview = async () => {
    setSummaryTest({ state: 'idle' });
    setSummaryPreview({ open: true });
    try {
      const call = httpsCallable<void, { subject: string; html: string }>(functions, 'summaryPreview');
      const { data } = await call();
      setSummaryPreview((p) => (p.open ? { open: true, data } : p));
    } catch (err) {
      setSummaryPreview((p) => (p.open ? { open: true, error: summaryErrorText(err) } : p));
    }
  };
  const closeSummaryPreview = () => setSummaryPreview({ open: false });
  const sendTestSummary = async () => {
    setSummaryTest({ state: 'sending' });
    try {
      const call = httpsCallable<void, { month: string; email: string }>(functions, 'sendSummaryTest');
      const { data } = await call();
      setSummaryTest({ state: 'sent', message: `Sent to ${data.email}. It can take a minute to arrive.` });
    } catch (err) {
      setSummaryTest({ state: 'error', message: summaryErrorText(err) });
    }
  };
  const [yearBusy, setYearBusy] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [memberCount, setMemberCount] = useState(0);

  // Fetch member count when delete modal opens
  useEffect(() => {
    if (!showDeleteConfirm || !householdId) return;
    getDocs(collection(db, 'households', householdId, 'members')).then((snap) => {
      setMemberCount(snap.size);
    });
  }, [showDeleteConfirm, householdId]);

  return (
    <>
          <ThemeSettings />

          {/* Preferences */}
          <h2 className="mappings-page-section-title">Preferences</h2>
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
                  <td className="mapping-cell-primary"><strong>Blur amounts</strong></td>
                  <td className="mapping-cell-meta">Hide amounts on this device.</td>
                  <td className="mapping-cell-actions">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={blurAmounts} onChange={(e) => onBlurAmountsChange(e.target.checked)} />
                      <span className="fixed-expense-toggle-track" />
                    </label>
                  </td>
                </tr>
                <tr>
                  <td className="mapping-cell-primary"><strong>Exclude reimbursed</strong></td>
                  <td className="mapping-cell-meta">Count only what you paid, not money paid back.</td>
                  <td className="mapping-cell-actions">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={excludeReimbursed} onChange={(e) => onExcludeReimbursedChange(e.target.checked)} />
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
                        onMonthBasisChange(asMonthBasis(v)).catch((err) => {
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
                {availableYears.length > 0 && (
                  <tr>
                    <td className="mapping-cell-primary"><strong>Year</strong></td>
                    <td className="mapping-cell-meta">The year the app shows.</td>
                    <td className="mapping-cell-actions">
                      <FilterSelect
                        value={selectedYear}
                        onChange={onYearChange}
                        options={[
                          ...availableYears.map((y) => ({ value: y, label: closedYears.includes(y) ? `${y} (closed)` : y })),
                          { value: '', label: 'All years' },
                        ]}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <EmailSettings householdId={householdId} onPreviewSummary={openSummaryPreview} />

          {/* Year-end Section */}
          {availableYears.length > 0 && (
            <>
              <h2 className="mappings-page-section-title">Year-end</h2>
              <p className="hint">
                Closed years are read-only. You can reopen one any time.
              </p>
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
                                } catch (err) {
                                  console.error('Failed to update year:', err);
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
          <h2 className="mappings-page-section-title">Account</h2>
          <p className="hint">Signed in as {userName}.</p>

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
                          setCodeCopied(true);
                          setTimeout(() => setCodeCopied(false), 2500);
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
              <button type="button" className="btn btn-xs btn-destructive" onClick={() => setShowDeleteConfirm(true)}>
                Delete account
              </button>
            </div>
          </div>
      <Modal
        open={summaryPreview.open}
        onClose={closeSummaryPreview}
        title="Monthly summary"
        description={summaryPreview.data ? summaryPreview.data.subject : 'The email for your latest month, as it would be sent.'}
        panelClassName="modal-panel--summary-preview"
      >
        <div className="summary-preview-frame">
          {summaryPreview.data ? (
            <iframe title="Monthly summary email preview" sandbox="" srcDoc={summaryPreview.data.html} />
          ) : (
            <p className={`summary-preview-message${summaryPreview.error ? ' summary-preview-message--error' : ''}`}>
              {summaryPreview.error ?? 'Making the preview…'}
            </p>
          )}
        </div>
        <div className="summary-preview-footer">
          <span className={`summary-test-status summary-test-status--${summaryTest.state}`} role="status">
            {summaryTest.message ?? 'Sent to everyone who has it on.'}
          </span>
          <div className="summary-preview-buttons">
            <button type="button" className="btn" disabled={summaryTest.state === 'sending' || !summaryPreview.data} onClick={sendTestSummary}>
              {summaryTest.state === 'sending' ? 'Sending…' : 'Send me a test'}
            </button>
            <button type="button" className="btn btn-save" onClick={closeSummaryPreview}>Done</button>
          </div>
        </div>
      </Modal>

      <Modal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete account"
        description="This action cannot be undone. All your data will be permanently deleted."
      >
        <ModalBodyPanel>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--text-muted)' }}>
            Are you sure you want to delete your account? This will permanently remove all your household data, statements, transactions, and settings.
          </p>
          {memberCount > 1 && (
            <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--red)', fontWeight: 600 }}>
              Warning: Your household has {memberCount} members. Deleting will remove all shared data for everyone in the household.
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-xs" onClick={() => setShowDeleteConfirm(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-xs btn-destructive"
              onClick={() => {
                setShowDeleteConfirm(false);
                onDeleteAccount();
              }}
            >
              Delete account
            </button>
          </div>
        </ModalBodyPanel>
      </Modal>

      {codeCopied && <div className="toast">Invite code copied to clipboard</div>}
    </>
  );
}
