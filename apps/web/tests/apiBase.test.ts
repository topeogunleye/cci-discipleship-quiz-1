import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NATIVE_API_BASE,
  apiCredentials,
  apiUrl,
  resolveApiBase,
  withPlaybackTicket,
} from '../src/lib/apiBase';

describe('apiBase resolution for web and Capacitor native shells', () => {
  it('uses same-origin relative URLs on standard web browsers', () => {
    expect(resolveApiBase({ isNative: false })).toBe('');
    expect(apiUrl('/api/auth/config', { isNative: false })).toBe('/api/auth/config');
    expect(apiCredentials({ isNative: false })).toBe('same-origin');
  });

  it('targets the hosted Pages API with credentialed CORS on Capacitor native', () => {
    expect(resolveApiBase({ isNative: true })).toBe(DEFAULT_NATIVE_API_BASE);
    expect(apiUrl('/api/auth/session', { isNative: true })).toBe(
      `${DEFAULT_NATIVE_API_BASE}/api/auth/session`,
    );
    expect(apiCredentials({ isNative: true })).toBe('include');
  });

  it('honors an explicit staging API base override and trims trailing slashes', () => {
    const staging = 'https://staging-v2-preprod-gate.cci-discipleship-quiz.pages.dev/';
    expect(apiUrl('/api/videos?key=foo.mp4', { apiBase: staging })).toBe(
      'https://staging-v2-preprod-gate.cci-discipleship-quiz.pages.dev/api/videos?key=foo.mp4',
    );
    expect(apiCredentials({ apiBase: staging })).toBe('include');
  });

  it('attaches playback tickets only to catalog video/transcript URLs on the trusted API origin', () => {
    const staging = 'https://staging-v2-preprod-gate.cci-discipleship-quiz.pages.dev';
    const videoWithTicket = new URL(
      withPlaybackTicket(`${staging}/api/videos?key=Section%201%2Fclip.mp4`, 'tok_123', {
        apiBase: staging,
      }),
    );
    expect(videoWithTicket.origin).toBe(staging);
    expect(videoWithTicket.pathname).toBe('/api/videos');
    expect(videoWithTicket.searchParams.get('key')).toBe('Section 1/clip.mp4');
    expect(videoWithTicket.searchParams.get('ticket')).toBe('tok_123');

    expect(
      withPlaybackTicket(`${staging}/transcript/lesson.vtt`, 'tok_123', { apiBase: staging }),
    ).toBe(`${staging}/transcript/lesson.vtt?ticket=tok_123`);

    // Must never attach tickets to third-party origins or unrelated API routes
    expect(
      withPlaybackTicket('https://evil.example/api/videos?key=a.mp4', 'tok_123', {
        apiBase: staging,
      }),
    ).toBe('https://evil.example/api/videos?key=a.mp4');
    expect(withPlaybackTicket(`${staging}/api/tutor`, 'tok_123', { apiBase: staging })).toBe(
      `${staging}/api/tutor`,
    );
  });
});
