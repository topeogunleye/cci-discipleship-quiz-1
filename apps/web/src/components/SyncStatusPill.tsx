import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { SyncStatusSnapshot } from '../lib/syncEngine';

export interface SyncStatusPillProps {
  status: SyncStatusSnapshot;
  modalOpen: boolean;
  onSyncNow: () => void;
  onSignIn?: (email: string, password: string) => Promise<{ error?: string }>;
  onSignOut?: () => Promise<void>;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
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
  modalOpen,
  onSyncNow,
  onSignIn,
  onSignOut,
}: SyncStatusPillProps) {
  const [requested, setRequested] = useState(false);
  const open = requested && !modalOpen;
  // A shortcut can open Tutor without an outside click. Let the modal take focus.
  useEffect(() => {
    if (modalOpen) setRequested(false);
  }, [modalOpen]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vv = window.visualViewport;
    // Fixed positioning uses layout coordinates, including when zoomed and panned.
    const x = vv?.offsetLeft ?? 0;
    const y = vv?.offsetTop ?? 0;
    const viewportWidth = vv?.width ?? window.innerWidth;
    const viewportHeight = vv?.height ?? window.innerHeight;
    const margin = 12;
    const width = Math.min(320, Math.max(0, viewportWidth - margin * 2));
    const left = Math.max(x + margin, Math.min(rect.right - width, x + viewportWidth - width - margin));
    const top = Math.max(y + margin, Math.min(rect.bottom + 8, y + viewportHeight - 160));
    const maxHeight = Math.max(0, y + viewportHeight - top - margin);

    setPopoverPos({ top, left, width, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverPos(null);
      return;
    }
    updatePopoverPosition();
    const onResizeOrScroll = () => updatePopoverPosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll);
    window.visualViewport?.addEventListener('resize', onResizeOrScroll);
    window.visualViewport?.addEventListener('scroll', onResizeOrScroll);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll);
      window.visualViewport?.removeEventListener('resize', onResizeOrScroll);
      window.visualViewport?.removeEventListener('scroll', onResizeOrScroll);
    };
  }, [open, updatePopoverPosition]);

  // Enter the portal once. Later viewport changes must preserve the active field.
  const panelReady = open && popoverPos !== null;
  useLayoutEffect(() => {
    const panel = dialogRef.current;
    if (!panelReady || !panel) return;
    const firstAction = panel.querySelector<HTMLElement>('button:enabled, input:enabled');
    (firstAction ?? panel).focus({ preventScroll: true });
  }, [panelReady]);

  useLayoutEffect(() => {
    const panel = dialogRef.current;
    const active = document.activeElement;
    if (!panel || !active || !panel.contains(active) || active === panel) return;
    // Scroll only the panel, leaving the page and zoom position undisturbed.
    const bounds = panel.getBoundingClientRect();
    const control = active.getBoundingClientRect();
    const gap = 6;
    if (control.bottom > bounds.bottom - gap) {
      panel.scrollTop += control.bottom - bounds.bottom + gap;
    } else if (control.top < bounds.top + gap) {
      panel.scrollTop -= bounds.top + gap - control.top;
    }
  }, [popoverPos]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setRequested(false);
        triggerRef.current?.focus();
      }
    };
    const dismissOutside = (e: Event) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!dialogRef.current || !dialogRef.current.contains(target))
      ) {
        setRequested(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('focusin', dismissOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('focusin', dismissOutside);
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

  const accessibleLabel = status.accountEmail
    ? `Sync and account (${label}, signed in as ${status.accountEmail})`
    : `Sync and account (${label})`;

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

  const dialogNode =
    open && popoverPos ? (
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-label="Offline Sync Details"
        data-testid="sync-details-dialog"
        id="sync-details"
        onKeyDown={event => {
          // The portal is last in the DOM. Continue in the header's tab order.
          if (event.key === 'Tab') {
            const actions = event.currentTarget.querySelectorAll('button:enabled, input:enabled');
            if (event.target !== actions[event.shiftKey ? 0 : actions.length - 1]) return;
            if (event.shiftKey) event.preventDefault();
          } else if (!(event.key === '/' && (event.ctrlKey || event.metaKey))) {
            return;
          }
          setRequested(false);
          triggerRef.current?.focus({ preventScroll: true });
        }}
        style={{
          ['--sync-panel-w' as string]: `min(${popoverPos.width}px, calc(100vw - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)))`,
          ['--sync-panel-top' as string]: `max(${popoverPos.top}px, env(safe-area-inset-top, 0px))`,
          top: 'var(--sync-panel-top)',
          left: `clamp(calc(env(safe-area-inset-left, 0px) + 12px), ${popoverPos.left}px, calc(100vw - var(--sync-panel-w) - env(safe-area-inset-right, 0px) - 12px))`,
          width: 'var(--sync-panel-w)',
          maxHeight: `min(${popoverPos.maxHeight}px, calc(100dvh - var(--sync-panel-top) - max(12px, env(safe-area-inset-bottom, 0px))))`,
        }}
        className="animate-card-reveal editorial-scroll fixed z-40 [overflow-wrap:anywhere] overflow-y-auto overscroll-contain rounded-2xl border border-hairline bg-card p-4 shadow-paper-lg sm:p-5"
      >
        <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
              Local Ledger
            </p>
            <h3 className="mt-0.5 font-serif text-base font-medium text-ink">
              Offline-First CRDT Sync
            </h3>
          </div>
          <span className="shrink-0 rounded-full border border-hairline bg-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-secondary">
            v{status.serverVersion}
          </span>
        </div>

        <dl className="mt-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Network</dt>
            <dd className="text-right font-semibold text-ink">
              {status.isOnline ? 'Online' : 'Offline (IndexedDB active)'}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Queued deltas</dt>
            <dd className="font-mono font-semibold text-ink">{status.pendingCount}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Total CRDT events</dt>
            <dd className="font-mono font-semibold text-ink">{status.totalEvents}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Last synced</dt>
            <dd className="text-right font-semibold text-ink">
              {formatRelativeTime(status.lastSyncedAt)}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Device ID</dt>
            <dd className="max-w-[min(100%,160px)] font-mono text-[11px] text-ink-secondary">
              {status.deviceId}
            </dd>
          </div>
        </dl>

        {status.lastError && (
          <p className="mt-3 rounded-xl border border-brand/25 bg-crimson-soft px-3 py-2 text-xs text-crimson-text">
            {status.lastError}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onSyncNow}
            disabled={!status.isOnline || status.state === 'syncing'}
            className="min-h-[44px] flex-auto rounded-full bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-45"
          >
            {status.state === 'syncing' ? 'Syncing…' : 'Sync now'}
          </button>
          <button
            type="button"
            onClick={() => {
              setRequested(false);
              triggerRef.current?.focus();
            }}
            className="min-h-[44px] rounded-full border border-edge px-3.5 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            Close
          </button>
        </div>

        {status.supabaseConfigured && (
          <div className="mt-4 border-t border-hairline pt-3.5">
            {status.accountEmail ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="min-w-0 font-medium text-ink-secondary">
                  {status.accountEmail}
                </span>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => void onSignOut()}
                    className="ml-2 min-h-[44px] shrink-0 px-2 font-semibold text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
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
                    className="min-h-[44px] w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    required
                    className="min-h-[44px] w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                  {authError && <p className="text-xs text-crimson-text">{authError}</p>}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] w-full rounded-full border border-brand/50 bg-crimson-soft px-3 py-2 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                  >
                    {submitting ? 'Signing in…' : 'Sign in'}
                  </button>
                </form>
              )
            )}
          </div>
        )}
      </div>
    ) : null;

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="sync-status-pill"
        data-sync-state={status.state}
        data-pending-count={status.pendingCount}
        onClick={() => setRequested((v) => !v)}
        aria-label={accessibleLabel}
        aria-expanded={open}
        aria-controls={open ? 'sync-details' : undefined}
        aria-haspopup="dialog"
        aria-live="polite"
        className={`inline-flex h-11 w-[52px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold shadow-pill transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:w-auto sm:min-w-[44px] sm:gap-2 sm:px-3 lg:min-w-[116px] ${pillClass}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        {/* Compact cloud/sync glyph on phone widths */}
        <svg
          className="h-4 w-4 shrink-0 sm:hidden"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
        </svg>
        <span className="sr-only sm:not-sr-only sm:max-w-[140px] sm:truncate">
          {label}
        </span>
        {status.accountEmail && (
          <span
            className="hidden h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ink/10 sm:inline-flex font-mono text-[10px] font-bold uppercase text-ink"
            aria-hidden="true"
          >
            {status.accountEmail.slice(0, 1)}
          </span>
        )}
      </button>

      {dialogNode && typeof document !== 'undefined'
        ? createPortal(dialogNode, document.body)
        : null}
    </div>
  );
}
