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

  let dotClass = 'bg-olive';
  let pillClass = 'border-hairline bg-card/85 text-ink-secondary hover:border-edge hover:text-ink';
  let label = 'Synced';

  if (status.state === 'offline') {
    dotClass = 'bg-brass';
    pillClass = 'border-brass/35 bg-brass-soft text-brass-text hover:border-brass/60';
    label = status.pendingCount > 0 ? `Offline · ${status.pendingCount} queued` : 'Offline';
  } else if (status.state === 'syncing') {
    dotClass = 'bg-brand animate-pulse';
    pillClass = 'border-brand/35 bg-crimson-soft text-crimson-text';
    label = 'Syncing…';
  } else if (status.state === 'pending') {
    dotClass = 'bg-brass';
    pillClass = 'border-brass/35 bg-brass-soft text-brass-text';
    label = `${status.pendingCount} pending`;
  } else if (status.state === 'local-only') {
    dotClass = 'bg-olive';
    pillClass = 'border-hairline bg-card/85 text-ink-secondary hover:border-edge hover:text-ink';
    label = status.totalEvents > 0 ? `Saved locally (${status.totalEvents})` : 'Local ready';
  } else if (status.state === 'error') {
    dotClass = 'bg-brand';
    pillClass = 'border-brand/40 bg-crimson-soft text-crimson-text';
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
        className={`inline-flex h-8 min-w-[116px] items-center justify-center gap-2 rounded-full border px-3 text-xs font-semibold shadow-pill transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${pillClass}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <span className="truncate">{label}</span>
        {status.accountEmail && (
          <span
            className="hidden h-4 w-4 items-center justify-center rounded-full bg-ink/10 font-mono text-[10px] font-bold uppercase text-ink sm:inline-flex"
            aria-hidden="true"
          >
            {status.accountEmail.slice(0, 1)}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Offline Sync Details"
          className="animate-card-reveal absolute right-0 z-50 mt-2.5 w-80 rounded-2xl border border-hairline bg-card p-5 shadow-paper-lg"
        >
          <div className="flex items-center justify-between border-b border-hairline pb-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                Local Ledger
              </p>
              <h3 className="mt-0.5 font-serif text-base font-medium text-ink">
                Offline-First CRDT Sync
              </h3>
            </div>
            <span className="rounded-full border border-hairline bg-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-secondary">
              v{status.serverVersion}
            </span>
          </div>

          <dl className="mt-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <dt className="text-ink-muted">Network</dt>
              <dd className="font-semibold text-ink">
                {status.isOnline ? 'Online' : 'Offline (IndexedDB active)'}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-muted">Queued deltas</dt>
              <dd className="font-mono font-semibold text-ink">{status.pendingCount}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-muted">Total CRDT events</dt>
              <dd className="font-mono font-semibold text-ink">{status.totalEvents}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-muted">Last synced</dt>
              <dd className="font-semibold text-ink">
                {formatRelativeTime(status.lastSyncedAt)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-muted">Device ID</dt>
              <dd className="max-w-[160px] truncate font-mono text-[11px] text-ink-secondary">
                {status.deviceId}
              </dd>
            </div>
          </dl>

          {status.lastError && (
            <p className="mt-3 rounded-xl border border-brand/25 bg-crimson-soft px-3 py-2 text-xs text-crimson-text">
              {status.lastError}
            </p>
          )}

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={!status.isOnline || status.state === 'syncing'}
              className="flex-1 rounded-full bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-45"
            >
              {status.state === 'syncing' ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-full border border-edge px-3.5 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
            >
              Close
            </button>
          </div>

          {status.supabaseConfigured && (
            <div className="mt-4 border-t border-hairline pt-3.5">
              {status.accountEmail ? (
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-medium text-ink-secondary">
                    {status.accountEmail}
                  </span>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={() => void onSignOut()}
                      className="ml-2 font-semibold text-crimson-text hover:underline"
                    >
                      Sign out
                    </button>
                  )}
                </div>
              ) : (
                onSignIn && (
                  <form onSubmit={handleSignIn} className="space-y-2.5">
                    <p className="text-xs font-semibold text-ink">
                      Sign in for cloud sync &amp; lesson videos
                    </p>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email"
                      required
                      className="w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      required
                      className="w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                    {authError && <p className="text-xs text-crimson-text">{authError}</p>}
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-full border border-brand/50 bg-crimson-soft px-3 py-2 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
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
