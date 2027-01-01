import type { SyncStatusSnapshot } from './syncEngine';

export type SyncBadgeTone = 'olive' | 'brass' | 'crimson' | 'neutral';

export interface SyncStatusPresentation {
  badgeLabel: string;
  badgeTone: SyncBadgeTone;
  dotClass: string;
  pillClass: string;
  accountBadge: string;
  heading: string;
  summary: string;
  connectionText: string;
  lastSyncedText: string;
  showWaitingRow: boolean;
  showSyncAction: boolean;
  syncActionLabel: string;
  syncActionDisabled: boolean;
  accessibleLabel: string;
}

export function formatRelativeSyncTime(ts: number | null, nowMs = Date.now()): string {
  if (ts === null || !Number.isFinite(ts)) return 'Not yet synced';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

const TONE_STYLES: Record<SyncBadgeTone, { dotClass: string; pillClass: string }> = {
  olive: {
    dotClass: 'bg-olive',
    pillClass: 'border-hairline bg-card/85 text-ink-secondary hover:border-edge hover:text-ink',
  },
  neutral: {
    dotClass: 'bg-ink-muted',
    pillClass: 'border-hairline bg-card/85 text-ink-secondary hover:border-edge hover:text-ink',
  },
  brass: {
    dotClass: 'bg-brass',
    pillClass: 'border-brass/35 bg-brass-soft text-brass-text hover:border-brass/60',
  },
  crimson: {
    dotClass: 'bg-brand',
    pillClass: 'border-brand/40 bg-crimson-soft text-crimson-text',
  },
};

/**
 * Single source of truth for the SyncStatusPill header badge, details popover,
 * timestamp display, and available sync action.
 *
 * Guarantees:
 * - Never claims a successful sync without verified sync evidence (`hasSyncedBefore` + `lastSyncedAt`).
 * - Never exposes another account's status or invents timestamps.
 * - Clearly distinguishes an earlier successful backup from current pending, offline, or failed work.
 */
export function describeSyncStatus(
  status: SyncStatusSnapshot,
  nowMs = Date.now(),
): SyncStatusPresentation {
  const isSignedIn = Boolean(status.accountEmail);
  const isGuestWithCloudAuth = status.supabaseConfigured && !isSignedIn;
  const hasVerifiedTimestamp =
    status.hasSyncedBefore &&
    status.lastSyncedAt !== null &&
    Number.isFinite(status.lastSyncedAt) &&
    (!status.supabaseConfigured || isSignedIn);

  const lastSyncedText = hasVerifiedTimestamp
    ? formatRelativeSyncTime(status.lastSyncedAt, nowMs)
    : 'Not yet synced';

  const connectionText = status.isOnline
    ? 'Online'
    : 'Offline (saved on this device)';

  const accountBadge = isSignedIn
    ? 'Signed in'
    : status.supabaseConfigured
      ? 'Guest'
      : 'This device';

  const showSyncAction = status.canSync && !isGuestWithCloudAuth;
  const syncActionDisabled = !showSyncAction || !status.isOnline || status.state === 'syncing';
  const syncActionLabel =
    status.state === 'syncing'
      ? 'Syncing…'
      : status.state === 'error'
        ? 'Retry sync'
        : 'Sync now';

  // Never show "Waiting to sync N" to signed-out guests or local-only sessions where cloud sync is not connected.
  const showWaitingRow = showSyncAction || (status.canSync && !isGuestWithCloudAuth && status.pendingCount > 0);

  let badgeLabel: string;
  let badgeTone: SyncBadgeTone;
  let heading: string;
  let summary: string;

  if (status.state === 'offline') {
    badgeTone = 'brass';
    if (isGuestWithCloudAuth) {
      badgeLabel = status.totalEvents > 0 ? 'Offline · Local' : 'Offline';
      heading = 'Offline · Saved on this device';
      summary =
        status.totalEvents > 0
          ? `${pluralize(status.totalEvents, 'study record')} saved on this device. Sign in when you reconnect to sync across devices.`
          : 'You can keep studying offline. Progress stays on this device until you sign in.';
    } else if (status.pendingCount > 0) {
      badgeLabel = `Offline · ${status.pendingCount} queued`;
      heading = `Offline · ${pluralize(status.pendingCount, 'update')} waiting`;
      summary = hasVerifiedTimestamp
        ? `${pluralize(status.pendingCount, 'new update')} saved on this device and will sync when you reconnect. Earlier progress remains backed up (${lastSyncedText}).`
        : `${pluralize(status.pendingCount, 'update')} saved on this device and will sync once you reconnect.`;
    } else {
      badgeLabel = 'Offline';
      heading = hasVerifiedTimestamp
        ? 'Offline · Earlier progress backed up'
        : 'Offline · Saved on this device';
      summary = hasVerifiedTimestamp
        ? `You can keep studying offline. Everything from your last sync (${lastSyncedText}) is backed up.`
        : isSignedIn
          ? `You are offline and ${status.accountEmail} has not synced on this device yet. New study progress will be saved locally.`
          : 'You can keep studying offline. Progress is saved on this device.';
    }
  } else if (status.state === 'syncing') {
    badgeTone = 'crimson';
    badgeLabel = 'Syncing…';
    heading = hasVerifiedTimestamp ? 'Syncing new updates…' : 'Syncing your progress…';
    summary =
      status.pendingCount > 0
        ? hasVerifiedTimestamp
          ? `Uploading ${pluralize(status.pendingCount, 'update')}. Your previous backup (${lastSyncedText}) remains intact.`
          : `Uploading ${pluralize(status.pendingCount, 'update')} to your account.`
        : hasVerifiedTimestamp
          ? `Checking for updates since your last sync (${lastSyncedText}).`
          : isSignedIn
            ? `Connecting your study progress with ${status.accountEmail}.`
            : 'Checking for study progress updates.';
  } else if (status.state === 'error') {
    badgeTone = 'crimson';
    badgeLabel =
      status.pendingCount > 0 ? `Sync failed · ${status.pendingCount} waiting` : 'Sync failed';
    heading = hasVerifiedTimestamp ? 'Latest sync failed' : 'Sync could not complete';
    if (hasVerifiedTimestamp) {
      summary =
        status.pendingCount > 0
          ? `${pluralize(status.pendingCount, 'new update')} still saved on this device waiting to retry. Your earlier backup (${lastSyncedText}) is unchanged.`
          : `Could not reach sync just now. Your earlier backup (${lastSyncedText}) is unchanged.`;
    } else {
      summary =
        status.pendingCount > 0
          ? `${pluralize(status.pendingCount, 'update')} saved safely on this device, but no cloud backup has completed yet.`
          : 'Progress stays safe on this device, and no cloud backup has completed yet.';
    }
  } else if (status.state === 'synced' && hasVerifiedTimestamp) {
    badgeTone = 'olive';
    badgeLabel = 'Synced';
    heading = 'All progress synced';
    summary = isSignedIn
      ? `Everything on this device is backed up to ${status.accountEmail}.`
      : 'Everything on this device is backed up.';
  } else if (status.state === 'pending' && showSyncAction) {
    badgeTone = 'brass';
    if (status.pendingCount > 0) {
      badgeLabel = `${status.pendingCount} pending`;
      heading = 'Updates waiting to sync';
      summary = hasVerifiedTimestamp
        ? `${pluralize(status.pendingCount, 'new update')} waiting to sync. Earlier progress was backed up ${lastSyncedText}.`
        : `${pluralize(status.pendingCount, 'update')} saved on this device and waiting for your first sync.`;
    } else {
      badgeLabel = 'Not synced yet';
      heading = 'Waiting for first sync';
      summary = isSignedIn
        ? `Signed in as ${status.accountEmail}. Sync has not finished on this device yet.`
        : 'No sync has completed on this device yet.';
    }
  } else {
    // Guest / local-only (including fresh guest with 0 events)
    badgeTone = status.totalEvents > 0 ? 'olive' : 'neutral';
    badgeLabel = 'Saved on device';
    heading = 'Saved on this device';
    if (isGuestWithCloudAuth) {
      summary =
        status.totalEvents > 0
          ? `${pluralize(status.totalEvents, 'study record')} saved on this device only. Sign in to back up and sync across devices.`
          : 'Studying as a guest. Progress stays on this device until you sign in.';
    } else {
      summary =
        status.totalEvents > 0
          ? `${pluralize(status.totalEvents, 'study record')} saved on this device. Cloud sync is not connected.`
          : 'Your progress is saved on this device. Cloud sync is not connected.';
    }
  }

  const toneStyle = TONE_STYLES[badgeTone];
  const dotClass =
    status.state === 'syncing' ? `${toneStyle.dotClass} animate-pulse` : toneStyle.dotClass;

  const accessibleLabel = status.accountEmail
    ? `Sync and account (${badgeLabel}, signed in as ${status.accountEmail})`
    : `Sync and account (${badgeLabel})`;

  return {
    badgeLabel,
    badgeTone,
    dotClass,
    pillClass: toneStyle.pillClass,
    accountBadge,
    heading,
    summary,
    connectionText,
    lastSyncedText,
    showWaitingRow,
    showSyncAction,
    syncActionLabel,
    syncActionDisabled,
    accessibleLabel,
  };
}
