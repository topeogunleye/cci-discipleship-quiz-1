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
import { describeSyncStatus } from '../lib/syncStatusModel';

export interface SyncStatusPillProps {
  status: SyncStatusSnapshot;
  modalOpen: boolean;
  openSignal?: number;
  advancedModes?: boolean;
  onToggleAdvancedModes?: (enabled: boolean) => void;
  onStartTour?: () => void;
  onRestoreChecklist?: () => void;
  onOpen?: () => void;
  onSyncNow: () => void;
  onSignIn?: (email: string, password: string) => Promise<{ error?: string }>;
  onSignUp?: (
    email: string,
    password: string,
  ) => Promise<{ error?: string; confirmationRequired?: boolean }>;
  onSignOut?: () => Promise<void>;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export default function SyncStatusPill({
  status,
  modalOpen,
  openSignal = 0,
  advancedModes = false,
  onToggleAdvancedModes,
  onStartTour,
  onRestoreChecklist,
  onOpen,
  onSyncNow,
  onSignIn,
  onSignUp,
  onSignOut,
}: SyncStatusPillProps) {
  const [requested, setRequested] = useState(false);
  const open = requested && !modalOpen;
  // A shortcut can open Tutor without an outside click. Let the modal take focus.
  useEffect(() => {
    if (modalOpen) setRequested(false);
  }, [modalOpen]);
  useEffect(() => {
    if (openSignal > 0 && !modalOpen) setRequested(true);
  }, [openSignal, modalOpen]);
  useEffect(() => {
    if (open) onOpen?.();
  }, [open, onOpen]);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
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
    const firstAction = panel.querySelector<HTMLElement>('button:enabled, input:enabled, summary');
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

  const view = describeSyncStatus(status);

  // If an action button unmounts while focused (e.g., sign-out or auth hydration),
  // keep keyboard focus inside the open dialog instead of dropping it to <body>.
  useLayoutEffect(() => {
    const panel = dialogRef.current;
    if (!panelReady || !panel) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const firstAction = panel.querySelector<HTMLElement>('button:enabled, input:enabled, summary');
    (firstAction ?? panel).focus({ preventScroll: true });
  }, [panelReady, view.showSyncAction, status.accountEmail]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) return;
    setAuthError(null);
    setAuthNotice(null);

    if (authMode === 'signup') {
      if (!onSignUp) return;
      if (password.length < 8) {
        setAuthError('Password must be at least 8 characters long.');
        return;
      }
      setSubmitting(true);
      const res = await onSignUp(trimmedEmail, password);
      setSubmitting(false);
      if (res.error) {
        setAuthError(res.error);
      } else {
        setPassword('');
        if (res.confirmationRequired) {
          setAuthNotice(
            `Account created for ${trimmedEmail}. Check your inbox to confirm your email, then sign in.`,
          );
          setAuthMode('signin');
        }
      }
      return;
    }

    if (!onSignIn) return;
    setSubmitting(true);
    const res = await onSignIn(trimmedEmail, password);
    setSubmitting(false);
    if (res.error) {
      setAuthError(res.error);
    } else {
      setPassword('');
    }
  }

  const storageDiagnostic = status.supabaseConfigured
    ? status.accountEmail
      ? 'Cloud account + browser storage (IndexedDB)'
      : 'Browser storage only (IndexedDB · sign in for cloud sync)'
    : status.canSync
      ? 'Browser storage (IndexedDB) + sync endpoint'
      : 'Browser storage only (IndexedDB)';

  const dialogNode =
    open && popoverPos ? (
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-label="Sync and Account Status"
        data-testid="sync-details-dialog"
        id="sync-details"
        onKeyDown={event => {
          // The portal is last in the DOM. Continue in the header's tab order.
          if (event.key === 'Tab') {
            const actions = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, summary'),
            ).filter(el => el.getClientRects().length > 0);
            if (actions.length === 0) return;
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
        <div className="flex items-start justify-between gap-2 border-b border-hairline pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                Account &amp; Backup
              </p>
              <span className="shrink-0 rounded-full border border-hairline bg-subtle px-2 py-0.5 text-[10.5px] font-semibold text-ink-secondary">
                {view.accountBadge}
              </span>
            </div>
            <h3
              data-testid="sync-details-heading"
              className="mt-1 font-serif text-base font-medium text-ink"
            >
              {view.heading}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              setRequested(false);
              triggerRef.current?.focus();
            }}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-inset text-sm text-ink-secondary transition-colors hover:border-edge hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            ✕
          </button>
        </div>

        <p
          data-testid="sync-status-summary"
          className="mt-3 text-xs leading-relaxed text-ink-secondary"
        >
          {view.summary}
        </p>

        <dl className="mt-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Connection</dt>
            <dd className="text-right font-semibold text-ink">{view.connectionText}</dd>
          </div>
          {view.showWaitingRow && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <dt className="text-ink-muted">Waiting to sync</dt>
              <dd data-testid="sync-waiting-count" className="font-mono font-semibold text-ink">
                {status.pendingCount}
              </dd>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Saved on this device</dt>
            <dd className="font-mono font-semibold text-ink">
              {status.totalEvents} {status.totalEvents === 1 ? 'study record' : 'study records'}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <dt className="text-ink-muted">Last synced</dt>
            <dd
              data-testid="sync-last-synced"
              className="text-right font-semibold text-ink"
            >
              {view.lastSyncedText}
            </dd>
          </div>
        </dl>

        {status.lastError && (
          <p
            role="alert"
            data-testid="sync-error-message"
            className="mt-3 rounded-xl border border-brand/25 bg-crimson-soft px-3 py-2 text-xs text-crimson-text"
          >
            {status.lastError}
          </p>
        )}

        {view.showSyncAction && (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={view.syncActionDisabled}
              className="min-h-[44px] flex-auto rounded-full bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-45"
            >
              {view.syncActionLabel}
            </button>
          </div>
        )}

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
                <form onSubmit={handleAuthSubmit} className="space-y-2.5">
                  <p className="text-xs font-semibold text-ink">
                    {authMode === 'signup'
                      ? 'Create an account to back up progress & watch lesson videos'
                      : 'Sign in to back up progress & watch lesson videos'}
                  </p>
                  <input
                    type="email"
                    aria-label="Email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email"
                    required
                    className="min-h-[44px] w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                  <input
                    type="password"
                    aria-label="Password"
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={authMode === 'signup' ? 'Password (8+ characters)' : 'Password'}
                    minLength={authMode === 'signup' ? 8 : undefined}
                    required
                    className="min-h-[44px] w-full rounded-xl border border-edge bg-inset px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                  {authError && (
                    <p role="alert" className="text-xs text-crimson-text">
                      {authError}
                    </p>
                  )}
                  {authNotice && (
                    <p
                      role="status"
                      data-testid="sync-auth-notice"
                      className="rounded-xl border border-olive/30 bg-olive-soft px-3 py-2 text-xs text-olive-text"
                    >
                      {authNotice}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] w-full rounded-full bg-brand px-3 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-50"
                  >
                    {submitting
                      ? authMode === 'signup'
                        ? 'Creating account…'
                        : 'Signing in…'
                      : authMode === 'signup'
                        ? 'Create account'
                        : 'Sign in'}
                  </button>
                  {onSignUp && (
                    <button
                      type="button"
                      data-testid="toggle-auth-mode-btn"
                      onClick={() => {
                        setAuthError(null);
                        setAuthNotice(null);
                        setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                      }}
                      className="min-h-[44px] w-full rounded-full border border-hairline bg-inset px-3 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      {authMode === 'signup'
                        ? 'Already have an account? Sign in instead'
                        : 'Need an account? Create one'}
                    </button>
                  )}
                </form>
              )
            )}
          </div>
        )}

        {onToggleAdvancedModes && (
          <div className="mt-4 border-t border-hairline pt-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">Advanced Study Modes</p>
                <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                  Unlock Flashcards, Timed Exam, and Weak Spots drills in Decks &amp; Studio.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={advancedModes}
                aria-label="Toggle Advanced Study Modes"
                data-testid="advanced-modes-switch"
                onClick={() => onToggleAdvancedModes(!advancedModes)}
                className={`relative inline-flex h-11 min-w-[60px] shrink-0 items-center justify-center rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  advancedModes
                    ? 'border-brand bg-brand text-white shadow-seal'
                    : 'border-edge bg-inset text-ink-secondary hover:text-ink'
                }`}
              >
                {advancedModes ? 'On' : 'Off'}
              </button>
            </div>
          </div>
        )}

        {onStartTour && (
          <div className="mt-4 border-t border-hairline pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-ink">Guided App Tour</p>
                <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                  Quick 4-step walkthrough of Today, Decks &amp; Studio, Tutor, and Sync.
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {onRestoreChecklist && (
                  <button
                    type="button"
                    data-testid="restore-first-steps-btn"
                    onClick={() => {
                      setRequested(false);
                      onRestoreChecklist();
                    }}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-inset px-3 py-1.5 text-xs font-semibold text-ink-muted transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    Show checklist
                  </button>
                )}
                <button
                  type="button"
                  data-testid="replay-product-tour-btn"
                  onClick={() => {
                    setRequested(false);
                    onStartTour();
                  }}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-edge bg-inset px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-brand/40 hover:text-crimson-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Take 30s tour
                </button>
              </div>
            </div>
          </div>
        )}

        <details
          data-testid="sync-technical-details"
          className="mt-4 border-t border-hairline pt-3 text-xs text-ink-secondary"
        >
          <summary className="cursor-pointer select-none rounded-lg py-1 font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
            Technical details
          </summary>
          <dl className="mt-2.5 space-y-1.5 rounded-xl border border-hairline bg-inset p-3 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <dt className="text-ink-muted">Sync version</dt>
              <dd className="font-mono font-semibold text-ink">
                {status.hasSyncedBefore ? `v${status.serverVersion}` : 'None'}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <dt className="text-ink-muted">Queued deltas</dt>
              <dd className="font-mono font-semibold text-ink">{status.pendingCount}</dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <dt className="text-ink-muted">Total CRDT events</dt>
              <dd className="font-mono font-semibold text-ink">{status.totalEvents}</dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <dt className="text-ink-muted">Device ID</dt>
              <dd className="max-w-[min(100%,160px)] font-mono text-ink-secondary">
                {status.deviceId}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <dt className="text-ink-muted">Storage</dt>
              <dd className="text-right text-ink-secondary">{storageDiagnostic}</dd>
            </div>
          </dl>
        </details>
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
        aria-label={view.accessibleLabel}
        aria-expanded={open}
        aria-controls={open ? 'sync-details' : undefined}
        aria-haspopup="dialog"
        aria-live="polite"
        className={`inline-flex h-11 w-[52px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold shadow-pill transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:w-auto sm:min-w-[44px] sm:gap-2 sm:px-3 lg:min-w-[116px] ${view.pillClass}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${view.dotClass}`} aria-hidden="true" />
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
          {view.badgeLabel}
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
