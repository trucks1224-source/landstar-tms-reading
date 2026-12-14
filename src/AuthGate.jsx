import React, { useEffect, useState } from 'react';
import App, { BotStatusLight } from './App.jsx';
import { supabase } from './lib/supabase.js';
import { startTeamData } from './lib/teamData.js';
import { isTmsOwner } from './lib/teamAdmin.js';
import {
  addSharedMembers,
  clearLocalWorkspace,
  flushCloudSyncNow,
  getSharedCustomers,
  leaveSharedCustomer,
  listTeammates,
  onSharedCustomersChange,
  onSyncStatus,
  removeSharedMember,
  shareCustomer,
  startCloudSync,
  setFastOrders,
  stopCloudSync,
  stopSharingCustomer,
  dataChangedEvent,
  subscribeToRemoteChanges
} from './lib/cloudSync.js';

const sharing = {
  getSharedCustomers,
  onSharedCustomersChange,
  listTeammates,
  shareCustomer,
  addSharedMembers,
  removeSharedMember,
  stopSharingCustomer,
  leaveSharedCustomer,
  setFastOrders
};

const statusLabels = {
  idle: '☁ Not synced',
  saving: '☁ Saving…',
  synced: '☁ Synced',
  error: '⚠ Sync problem – retrying'
};

function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) setError(signInError.message);
    setBusy(false);
  };

  const [notice, setNotice] = useState('');
  // Emails a link back to this TMS; opening it shows "Choose your password".
  const handleForgot = async () => {
    setError('');
    setNotice('');
    if (!email.trim()) { setError('Type your email first, then click Forgot password?'); return; }
    setBusy(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/` });
    setBusy(false);
    if (resetError && /rate limit/i.test(resetError.message || '')) {
      setError('Too many password emails right now. Ask the TMS owner for a temporary password instead (⚙ My Settings → Team).');
    } else if (resetError) setError(resetError.message);
    else setNotice(`If ${email.trim()} has a TMS account, a link to choose a new password is on its way.`);
  };

  return (
    <div className="h-screen flex items-center justify-center bg-[#0b132b] text-white">
      <form onSubmit={handleSubmit} className="w-80 bg-[#121829] border border-[#1c2541] rounded p-5 space-y-3">
        <h1 className="text-sm font-bold text-gray-200">Landstar TMS – Sign in</h1>
        <input
          type="email"
          value={email}
          onChange={event => setEmail(event.target.value)}
          placeholder="Email"
          autoComplete="username"
          required
          className="w-full bg-[#161f36] border border-[#1c2541] rounded p-2 text-xs text-white placeholder-gray-500"
        />
        <input
          type="password"
          value={password}
          onChange={event => setPassword(event.target.value)}
          placeholder="Password"
          autoComplete="current-password"
          required
          className="w-full bg-[#161f36] border border-[#1c2541] rounded p-2 text-xs text-white placeholder-gray-500"
        />
        {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}
        {notice && <p role="status" className="text-[11px] text-emerald-300">{notice}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-2 py-1.5 text-xs font-bold rounded"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <button type="button" onClick={handleForgot} disabled={busy} className="w-full text-[11px] text-blue-400 hover:text-blue-300 underline">
          Forgot password?
        </button>
      </form>
    </div>
  );
}

// Invite and password-reset links land here: the person is signed in by the link and
// chooses a password before the TMS opens.
function SetPasswordForm({ email, onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const handleSubmit = async event => {
    event.preventDefault();
    setError('');
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    // Also clears the "temporary password" mark the owner's Add teammate set.
    const { error: updateError } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
    setBusy(false);
    if (updateError) setError(updateError.message);
    else onDone();
  };
  return (
    <div className="h-screen flex items-center justify-center bg-[#0b132b] text-white">
      <form onSubmit={handleSubmit} className="w-80 bg-[#121829] border border-[#1c2541] rounded p-5 space-y-3">
        <h1 className="text-sm font-bold text-gray-200">Landstar TMS – Choose your password</h1>
        {email && <p className="text-[11px] text-gray-400">{email}</p>}
        <input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="New password (8+ characters)"
          autoComplete="new-password" required className="w-full bg-[#161f36] border border-[#1c2541] rounded p-2 text-xs text-white placeholder-gray-500" />
        <input type="password" value={confirm} onChange={event => setConfirm(event.target.value)} placeholder="Type it again"
          autoComplete="new-password" required className="w-full bg-[#161f36] border border-[#1c2541] rounded p-2 text-xs text-white placeholder-gray-500" />
        {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}
        <button type="submit" disabled={busy} className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-2 py-1.5 text-xs font-bold rounded">
          {busy ? 'Saving…' : 'Save password and open the TMS'}
        </button>
      </form>
    </div>
  );
}

// True when this page was opened from an invite or password-reset email link. Read once when
// the page loads: Supabase removes the link's details from the address bar right after.
const openedFromPasswordLink = typeof window !== 'undefined'
  && /type=(invite|recovery)/.test(`${window.location.hash}${window.location.search}`);

function SyncBadge({ email }) {
  const [status, setStatus] = useState('idle');
  useEffect(() => onSyncStatus(setStatus), []);

  const handleSignOut = async () => {
    // Edits the TMS is still about to save (App.jsx saves shortly after typing stops) go first.
    window.__tmsFlushSaves?.();
    await flushCloudSyncNow();
    await supabase.auth.signOut();
    clearLocalWorkspace();
  };

  return (
    // tms-sync-badge: on phones it sits at the end of the page instead of covering the 📞 Calls menu.
    <div className="tms-sync-badge fixed bottom-2 right-2 z-50 flex items-center gap-2 rounded bg-[#161f36]/90 border border-[#1c2541] px-2 py-1 text-[10px] text-gray-300">
      <span className={status === 'error' ? 'text-red-400' : status === 'synced' ? 'text-emerald-400' : ''}>
        {statusLabels[status]}
      </span>
      <span className="tms-sync-email text-gray-500">{email}</span>
      <span className="tms-sync-bot"><BotStatusLight /></span>
      <button
        type="button"
        onClick={() => window.__tmsOpenSettings?.()}
        className="bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-semibold px-2 py-0.5 rounded"
      >
        ⚙ My Settings
      </button>
      <button type="button" onClick={handleSignOut} className="text-blue-400 hover:text-blue-300 underline">
        Sign out
      </button>
    </div>
  );
}

// Signs each teammate in to their own workspace and keeps it in step with the
// database. When Supabase is not configured the app runs on browser storage only.
export default function AuthGate() {
  const [session, setSession] = useState(null);
  const [phase, setPhase] = useState(supabase ? 'loading' : 'local');
  const [syncError, setSyncError] = useState('');
  // Opened from an invite / password-reset email: choose a password before the TMS loads.
  const [needsPassword, setNeedsPassword] = useState(openedFromPasswordLink);

  useEffect(() => {
    if (!supabase) return undefined;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setPhase(data.session ? 'syncing' : 'signedOut');
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setNeedsPassword(true);
      setSession(current => {
        if (current?.user?.id === nextSession?.user?.id) return nextSession;
        setPhase(nextSession ? 'syncing' : 'signedOut');
        return nextSession;
      });
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;
  useEffect(() => {
    if (!supabase || !userId) return undefined;
    let cancelled = false;
    let unsubscribe = () => {};
    setSyncError('');
    startCloudSync(userId)
      .then(() => {
        if (cancelled) return;
        const stopRemote = subscribeToRemoteChanges(userId);
        // 🔥 Hot lanes and ⬆ RAISED badges are shared with the whole team (src/lib/teamData.js).
        const team = startTeamData({
          supabase,
          userId,
          isOwner: isTmsOwner(userId),
          onChange: () => window.dispatchEvent(new Event(dataChangedEvent))
        });
        unsubscribe = () => { stopRemote(); team.stop(); };
        setPhase('ready');
      })
      .catch(error => {
        console.error('Could not load your workspace:', error);
        if (!cancelled) {
          setSyncError(error.message || 'Could not reach the cloud database.');
          setPhase('error');
        }
      });
    return () => {
      cancelled = true;
      unsubscribe();
      stopCloudSync();
    };
  }, [userId]);

  useEffect(() => {
    if (phase !== 'ready') return undefined;
    const flush = () => {
      if (document.visibilityState !== 'hidden') return;
      window.__tmsFlushSaves?.();
      flushCloudSyncNow();
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, [phase]);

  if (phase === 'local') return <App />;
  // A temporary password from Add teammate must be replaced before the TMS opens.
  const temporaryPassword = Boolean(session?.user?.user_metadata?.must_change_password);
  if ((needsPassword || temporaryPassword) && session) {
    return (
      <SetPasswordForm
        email={session.user?.email}
        onDone={() => {
          // Drop the link's #access_token=... from the address bar.
          window.history.replaceState(null, '', window.location.pathname);
          setNeedsPassword(false);
        }}
      />
    );
  }
  if (phase === 'loading' || phase === 'syncing') {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0b132b] text-xs text-gray-300">
        {phase === 'syncing' ? 'Loading your workspace…' : 'Loading…'}
      </div>
    );
  }
  if (phase === 'signedOut') return <LoginForm />;
  if (phase === 'error') {
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-3 bg-[#0b132b] text-xs text-gray-200">
        <p>Could not load your workspace: {syncError}</p>
        <p className="text-gray-400">Your data in this browser is untouched. Check the connection and the Supabase setup, then retry.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-blue-600 hover:bg-blue-500 px-3 py-1.5 font-bold rounded"
        >
          Retry
        </button>
      </div>
    );
  }
  return (
    <>
      <App sharing={sharing} userId={userId} />
      <SyncBadge email={session?.user?.email} />
    </>
  );
}
