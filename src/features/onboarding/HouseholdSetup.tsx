import { useEffect, useState } from 'react';
import { asRole, ROLE_HINT, ROLE_LABEL, type MemberRole } from '../../lib/roles';
import { doc, getDoc, setDoc, addDoc, collection, Timestamp, writeBatch } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, signOutAndForget } from '../../firebase';
import stevieLogoWithText from '../../assets/stevie-logo-with-text.png';
import stevieLogoRedBadge from '../../assets/stevie-logo-login-note-open.png';
import { ThemeToggleButton } from '../../components/ui/ThemeToggleButton';
import { forgetPendingInvite, pendingInvite } from '../../lib/invites';

interface Props {
  uid: string;
  userName: string;
  userEmail: string;
  onComplete: (justCreated?: boolean) => void;
  /** Shown once at the top, e.g. when the owner has removed you from your household */
  notice?: string;
}

/** An invite as the person it's for sees it (householdInvites/{token}) */
interface Invite {
  token: string;
  householdId: string;
  householdName: string;
  invitedByName: string;
  email: string;
  expiresAt: Date;
  role: MemberRole;
}

export function HouseholdSetup({ uid, userName, userEmail, onComplete, notice }: Props) {
  const [mode, setMode] = useState<'choose' | 'create' | 'join' | 'invite'>(() => (pendingInvite() ? 'invite' : 'choose'));
  const [invite, setInvite] = useState<Invite | null>(null);
  /** Why an invite link can't be used, in words */
  const [inviteProblem, setInviteProblem] = useState('');
  const [householdName, setHouseholdName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [logoRedBadge, setLogoRedBadge] = useState(false);
  /** Whether this email may create a household (config/access, asked of the server); null until known */
  const [canCreate, setCanCreate] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    httpsCallable<void, { canCreate: boolean }>(functions, 'householdAccess')()
      .then((r) => { if (!cancelled) setCanCreate(r.data.canCreate); })
      // Couldn't ask: let them try, and Create says so if they can't
      .catch(() => {});
    return () => { cancelled = true; };
  }, [uid]);

  const notApproved = `${userEmail || 'This account'} can’t create a household yet. Ask whoever runs the app to approve this email, or ask a household’s owner to invite you.`;

  // Opened from an invite link: look it up. Only the person it's for can read it (see firestore.rules)
  useEffect(() => {
    const token = pendingInvite();
    if (!token) return;
    let cancelled = false;
    getDoc(doc(db, 'householdInvites', token))
      .then((snap) => {
        if (cancelled) return;
        const d = snap.data();
        if (!snap.exists() || !d) {
          setInviteProblem('This invite has been cancelled or already used. Ask for a new one.');
          return;
        }
        const expiresAt = d.expiresAt?.toDate?.() as Date | undefined;
        if (!expiresAt || expiresAt.getTime() < Date.now()) {
          setInviteProblem('This invite has expired. Ask whoever sent it for a new one.');
          return;
        }
        setInvite({ token, householdId: d.householdId, householdName: d.householdName || 'a household', invitedByName: d.invitedByName || 'Someone', email: d.email, expiresAt, role: asRole(d.role) });
      })
      .catch(() => {
        // Permission denied: it's for a different email (or was removed)
        // Refused: it's for a different email, or it's been cancelled or used (the rules don't say which)
        if (!cancelled) setInviteProblem(`This invite can’t be used by ${userEmail || 'this account'}. It may be for a different email, or cancelled or already used. Sign in with the Google account it was sent to, or ask for a new invite.`);
      });
    return () => { cancelled = true; };
  }, [userEmail]);

  const acceptInvite = async () => {
    if (!invite) return;
    setLoading(true);
    setError('');
    try {
      // inviteToken is what the security rules check: an invite for this email, this household, not expired,
      // and used up in the same step so it works once
      const batch = writeBatch(db);
      batch.set(doc(db, 'households', invite.householdId, 'members', uid), {
        email: userEmail,
        name: userName,
        joinedAt: Timestamp.now(),
        inviteToken: invite.token,
        role: invite.role,
      });
      batch.delete(doc(db, 'householdInvites', invite.token));
      await batch.commit();
      await setDoc(doc(db, 'users', uid), { householdId: invite.householdId, email: userEmail, name: userName });
      forgetPendingInvite();
      onComplete();
    } catch {
      setError('Couldn’t join. The invite may have expired or been cancelled: ask for a new one.');
    } finally {
      setLoading(false);
    }
  };

  const createHousehold = async () => {
    if (!householdName.trim()) {
      setError('Enter a household name');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const householdRef = await addDoc(collection(db, 'households'), {
        name: householdName.trim(),
        createdBy: uid,
        createdAt: Timestamp.now(),
      });

      await setDoc(doc(db, 'households', householdRef.id, 'members', uid), {
        email: userEmail,
        name: userName,
        joinedAt: Timestamp.now(),
      });

      await setDoc(doc(db, 'users', uid), {
        householdId: householdRef.id,
        email: userEmail,
        name: userName,
      });

      onComplete(true);
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'permission-denied') {
        // Only approved accounts may create a household (config/access in Firestore)
        setError(notApproved);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to create household');
      }
    } finally {
      setLoading(false);
    }
  };

  const switchGoogleAccount = async () => {
    setError('');
    try {
      await signOutAndForget();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out');
    }
  };

  const heading =
    mode === 'choose' ? 'Welcome'
      : mode === 'create' ? 'Name your household'
      : mode === 'invite' && invite ? `Join ${invite.householdName}`
      : 'Join a household';

  return (
    <div className="login-container">
      <ThemeToggleButton />
      <div className="household-layout">
        <div className="household-card">
          <div className="household-card-body">
            <div className="household-card-header">
              <button
                type="button"
                className="onboarding-logo-btn"
                onClick={() => setLogoRedBadge((v) => !v)}
                aria-pressed={logoRedBadge}
                aria-label={logoRedBadge ? 'Show green wordmark logo' : 'Show red wordmark logo'}
              >
                <div className="household-logo-wrap">
                  <img
                    src={logoRedBadge ? stevieLogoRedBadge : stevieLogoWithText}
                    alt=""
                    className="household-brand-logo"
                    width={256}
                    height={256}
                  />
                </div>
              </button>
              <h1 className="household-title">{heading}</h1>
            </div>

            {notice && <p className="household-notice" role="status">{notice}</p>}

            {mode === 'choose' && (
              <>
                <p className="login-subtitle household-subtitle">Set up your household to get started</p>
                <div className="household-options">
                  <button
                    type="button"
                    className="household-option"
                    onClick={() => { if (canCreate === false) { setError(notApproved); return; } setError(''); setMode('create'); }}
                  >
                    <strong>Create household</strong>
                    <span>{canCreate === false ? 'Needs this email approved first' : 'Start fresh and invite others to join'}</span>
                  </button>
                  <button type="button" className="household-option" onClick={() => { setError(''); setMode('join'); }}>
                    <strong>Join household</strong>
                    <span>With an invite from its owner</span>
                  </button>
                </div>
              </>
            )}

            {mode === 'create' && (
              <>
                <p className="login-subtitle household-subtitle">
                  This name appears throughout the app for your household.
                </p>
                <input
                  type="text"
                  className="text-input"
                  placeholder="e.g. Denver's College Fund"
                  value={householdName}
                  onChange={(e) => setHouseholdName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void createHousehold();
                    }
                  }}
                  autoFocus
                />
                <p className="household-privacy">
                  Your data is kept in a secure database that only your household can see. Uploads are read by
                  Claude to fill in your purchases, and the files aren’t kept.
                </p>
                <div className="household-actions household-actions--single-primary">
                  <button
                    type="button"
                    className="btn btn-save"
                    onClick={() => void createHousehold()}
                    disabled={loading}
                  >
                    {loading ? 'Creating...' : 'Create'}
                  </button>
                </div>
              </>
            )}

            {mode === 'join' && (
              <>
                <p className="login-subtitle household-subtitle">
                  Ask the household’s owner to invite <strong>{userEmail}</strong> from Settings › People & account. They’ll
                  send you a link: open it on this device and you’ll join straight away.
                </p>
                <div className="household-actions household-actions--single-primary">
                  <button type="button" className="btn" onClick={() => setMode('choose')}>Back</button>
                </div>
              </>
            )}

            {mode === 'invite' && !invite && !inviteProblem && (
              <p className="login-subtitle household-subtitle">Checking your invite…</p>
            )}

            {mode === 'invite' && inviteProblem && (
              <>
                <p className="login-subtitle household-subtitle">{inviteProblem}</p>
                <div className="household-actions household-actions--single-primary">
                  <button type="button" className="btn" onClick={() => { forgetPendingInvite(); setInviteProblem(''); setMode('choose'); }}>Back</button>
                </div>
              </>
            )}

            {mode === 'invite' && invite && (
              <>
                <p className="login-subtitle household-subtitle">
                  {invite.invitedByName} invited {invite.email} to join as {invite.role === 'admin' ? 'an' : 'a'} {ROLE_LABEL[invite.role]}.
                  You’ll see everything in {invite.householdName}: its cards, statements, purchases and pay.
                  {' '}{ROLE_HINT[invite.role]}.
                </p>
                <div className="household-actions household-actions--single-primary">
                  <button type="button" className="btn btn-save" onClick={() => void acceptInvite()} disabled={loading}>
                    {loading ? 'Joining…' : `Join ${invite.householdName}`}
                  </button>
                </div>
              </>
            )}

            {error && <p className="login-error household-inline-error">{error}</p>}
          </div>

          {/* Which account this is: invites and approval both go by email */}
          <div className="household-card-footer">
            <span className="household-signed-in">Signed in as {userEmail}</span>
            <button type="button" className="household-setup-account-back" onClick={() => void switchGoogleAccount()}>
              Use a different Google account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
