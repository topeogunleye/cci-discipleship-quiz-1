import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SyncStatusSnapshot } from '../lib/syncEngine';

export interface SyncStatusPillProps {
  status: SyncStatusSnapshot;
  onSyncNow: () => void;
  onSignIn?: (email: string, password: string) => Promise<{ error?: string }>;
  onSignOut?: () => Promise<void>;
}

function formatRelativeTime(ts: number | null): string {
  if (!ts) return 'Not yet synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function SyncStatusPill({
  status,
  onSyncNow,
  onSignIn,
  onSignOut,
}: SyncStatusPillProps) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  let dotClass = 'bg-emerald-600';
  let pillClass = 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100';
  let label = 'Synced';

  if (status.state === 'offline') {
    dotClass = 'bg-amber-600';
    pillClass = 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100';
    label = status.pendingCount > 0 ? `Offline · ${status.pendingCount} queued` : 'Offline';
  } else if (status.state === 'syncing') {
    dotClass = 'bg-brand animate-pulse';
    pillClass = 'border-brand/30 bg-brand/5 text-brand-dark hover:bg-brand/10';
    label = 'Syncing…';
  } else if (status.state === 'pending') {
    dotClass = 'bg-indigo-600';
    pillClass = 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100';
    label = `${status.pendingCount} pending`;
  } else if (status.state === 'local-only') {
    dotClass = 'bg-slate-600';
    pillClass = 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200';
    label = status.totalEvents > 0 ? `Saved locally (${status.totalEvents})` : 'Local ready';
  } else if (status.state === 'error') {
    dotClass = 'bg-rose-600';
    pillClass = 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100';
    label = 'Sync retry';
  }

  async function handleSignIn(e: FormEvent) {
    e.preventDefault();
    if (!onSignIn || !email.trim() || !password) return;
    setSubmitting(true);
    setAuthError(null);
    const res = await onSignIn(email.trim(), password);
    setSubmitting(false);
    if (res.error) {
      setAuthError(res.error);
    } else {
      setPassword('');
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="sync-status-pill"
        data-sync-state={status.state}
        data-pending-count={status.pendingCount}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-live="polite"
        className={`inline-flex min-w-[126px] items-center justify-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${pillClass}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Offline Sync Details"
          className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Offline-First CRDT Sync</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              v{status.serverVersion}
            </span>
          </div>

          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-600">Network</dt>
              <dd className="font-semibold text-slate-900">
                {status.isOnline ? 'Online' : 'Offline (IndexedDB active)'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Queued deltas</dt>
              <dd className="font-semibold text-slate-900">{status.pendingCount}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Total CRDT events</dt>
              <dd className="font-semibold text-slate-900">{status.totalEvents}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Last synced</dt>
              <dd className="font-semibold text-slate-900">
                {formatRelativeTime(status.lastSyncedAt)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Device ID</dt>
              <dd className="font-mono text-[11px] text-slate-700">{status.deviceId}</dd>
            </div>
          </dl>

          {status.lastError && (
            <p className="mt-2.5 rounded-lg bg-rose-50 px-2.5 py-2 text-xs text-rose-800">
              {status.lastError}
            </p>
          )}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={!status.isOnline || status.state === 'syncing'}
              className="flex-1 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status.state === 'syncing' ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Close
            </button>
          </div>

          {status.supabaseConfigured && (
            <div className="mt-4 border-t border-slate-200 pt-3">
              {status.accountEmail ? (
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-medium text-slate-700">
                    Signed in as {status.accountEmail}
                  </span>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={() => void onSignOut()}
                      className="ml-2 font-semibold text-brand hover:underline"
                    >
                      Sign out
                    </button>
                  )}
                </div>
              ) : (
                onSignIn && (
                  <form onSubmit={handleSignIn} className="space-y-2">
                    <p className="text-xs font-semibold text-slate-800">
                      Sign in for Supabase cloud sync
                    </p>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email"
                      required
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      required
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                    {authError && <p className="text-xs text-rose-700">{authError}</p>}
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-lg border border-brand bg-brand/5 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white"
                    >
                      {submitting ? 'Signing in…' : 'Sign in'}
                    </button>
                  </form>
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
