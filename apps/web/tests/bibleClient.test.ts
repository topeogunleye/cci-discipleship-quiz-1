import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import {
  __clearBibleMemoryCacheForTests,
  fetchBiblePassage,
  loadCachedBiblePassages,
} from '../src/lib/bibleClient.js';
import { deleteDb } from '../src/lib/studyCore.js';

describe('bibleClient edition integrity & API.Bible routing', () => {
  beforeEach(async () => {
    __clearBibleMemoryCacheForTests();
    await deleteDb();
  });

  it('routes ASV primarily through /api/api-bible (APIBIBLE_ASV) and persists verified public-domain ASV', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/api-bible')) {
        return new Response(
          JSON.stringify({
            reference: 'Romans 8:33–34',
            text: 'Who shall lay anything to the charge of God’s elect? It is God that justifieth;',
            version: { id: 'APIBIBLE_ASV', abbreviation: 'ASV' },
            copyright: 'American Standard Version (Public Domain).',
            fumsTokens: ['tok-1'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected fallback' }), { status: 500 });
    };

    const result = await fetchBiblePassage('Romans 8:33-34', 'ASV', {
      fetcher: mockFetch,
      isOnline: true,
    });

    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('/api/api-bible');
    expect(requestedUrls[0]).toContain('version=APIBIBLE_ASV');
    expect(result.translation).toBe('ASV');
    expect(result.requestedTranslation).toBe('ASV');
    expect(result.fallback).toBe(false);
    expect(result.provider).toBe('api-bible');

    const cached = await loadCachedBiblePassages();
    expect(cached).toHaveLength(1);
    expect(cached[0].translation).toBe('ASV');
  });

  it('routes NKJV through /api/api-bible (APIBIBLE_NKJV) and keeps licensed NKJV session-only (not in IndexedDB)', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          reference: 'Romans 8:33–34',
          text: 'Who shall bring a charge against God’s elect? It is God who justifies.',
          version: { id: 'APIBIBLE_NKJV', abbreviation: 'NKJV' },
          copyright: 'Scripture taken from the New King James Version®.',
          fumsTokens: ['tok-nkjv'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const result = await fetchBiblePassage('Romans 8:33-34', 'NKJV', {
      fetcher: mockFetch,
      isOnline: true,
    });

    expect(requestedUrls[0]).toContain('version=APIBIBLE_NKJV');
    expect(result.translation).toBe('NKJV');
    expect(result.fallback).toBe(false);
    expect(result.provider).toBe('api-bible');

    // Licensed NKJV from API.Bible must not persist in IndexedDB
    const cached = await loadCachedBiblePassages();
    expect(cached).toHaveLength(0);
  });

  it('never labels or caches a YouVersion AMP fallback under ASV', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes('/api/api-bible')) {
        return new Response(JSON.stringify({ error: 'API.Bible unavailable' }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          reference: 'Romans 8:33–34',
          text: 'Who will bring any charge against God’s elect (His chosen ones)?',
          version: { id: 1588, abbreviation: 'AMP' },
          copyright: 'Amplified® Bible (AMP), Copyright © 2015 by The Lockman Foundation.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const first = await fetchBiblePassage('Romans 8:33-34', 'ASV', {
      fetcher: mockFetch,
      isOnline: true,
    });

    expect(first.translation).toBe('AMP');
    expect(first.requestedTranslation).toBe('ASV');
    expect(first.fallback).toBe(true);
    expect(first.provider).toBe('youversion');

    // Cached entry, if any, must be stored under AMP, never ASV
    const cached = await loadCachedBiblePassages();
    expect(cached.every((entry) => entry.translation !== 'ASV')).toBe(true);

    // Re-requesting ASV must NOT get a false ASV cache hit containing AMP text
    const second = await fetchBiblePassage('Romans 8:33-34', 'ASV', {
      fetcher: mockFetch,
      isOnline: true,
    });
    expect(calls).toBe(4);
    expect(second.translation).toBe('AMP');
    expect(second.fallback).toBe(true);
  });
});
