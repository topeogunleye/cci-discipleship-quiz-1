/**
 * apiBase.ts — Cross-platform API base URL & credential resolution for DiscipleOS v2.
 *
 * - On standard web deployments (production, Cloudflare Pages previews, local Vite dev),
 *   returns '' so requests hit same-origin `/api/...` and `/transcript/...` routes.
 * - On Capacitor native shells (Android `https://localhost`, iOS `capacitor://localhost`),
 *   resolves the hosted Pages API origin (`VITE_API_BASE` -> `window.CCI_API_BASE` ->
 *   production default) and enables credentialed cross-origin requests + playback tickets.
 */
import { isNativePlatform } from './nativeBridge';

export const DEFAULT_NATIVE_API_BASE = 'https://cci-discipleship-quiz.pages.dev';

declare global {
  interface Window {
    CCI_API_BASE?: string;
  }
}

export interface ApiBaseOptions {
  apiBase?: string;
  isNative?: boolean;
}

function normalizeBase(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return '';
  return trimmed;
}

export function resolveApiBase(opts: ApiBaseOptions = {}): string {
  const explicit = normalizeBase(opts.apiBase);
  if (explicit) return explicit;

  const envBase = normalizeBase(
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE as string | undefined)
      : undefined,
  );
  if (envBase) return envBase;

  const windowBase =
    typeof window !== 'undefined' ? normalizeBase(window.CCI_API_BASE) : '';
  if (windowBase) return windowBase;

  const native = opts.isNative ?? isNativePlatform();
  if (native) return DEFAULT_NATIVE_API_BASE;

  return '';
}

export function apiUrl(path: string, opts: ApiBaseOptions = {}): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = resolveApiBase(opts);
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function apiCredentials(opts: ApiBaseOptions = {}): RequestCredentials {
  return resolveApiBase(opts) ? 'include' : 'same-origin';
}

/**
 * Append a short-lived native playback ticket only onto trusted `/api/videos` or
 * `/transcript/*.vtt` URLs matching our resolved API origin.
 */
export function withPlaybackTicket(
  targetUrl: string,
  ticket: string | null | undefined,
  opts: ApiBaseOptions = {},
): string {
  if (!targetUrl || !ticket || !ticket.trim()) return targetUrl;
  const base = resolveApiBase(opts);
  const originBase =
    base || (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  if (!originBase) return targetUrl;

  try {
    const parsed = new URL(targetUrl, `${originBase}/`);
    const expected = new URL(`${originBase}/`);
    if (parsed.origin !== expected.origin) return targetUrl;
    const isAllowedPath =
      parsed.pathname === '/api/videos' ||
      /^\/transcript\/[A-Za-z0-9._-]+\.vtt$/i.test(parsed.pathname);
    if (!isAllowedPath) return targetUrl;
    parsed.searchParams.set('ticket', ticket.trim());
    return base ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return targetUrl;
  }
}
