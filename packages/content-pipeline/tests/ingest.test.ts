import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EMBEDDING_DIM,
  buildEnrichedChunks,
  computeLocalHashEmbedding,
  extractScriptureRefs,
  parseRefTimestampSeconds,
  pruneStaleChunksInSupabase,
  runIngestion,
  upsertChunksToSupabase,
} from '../src/ingest.js';

const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

describe('scripture & timestamp extraction', () => {
  it('extracts written and spoken Bible references into canonical form', () => {
    const refs = extractScriptureRefs(
      'See Romans 8:33–34, John 3:18-19, Psalms 24:1, and Isaiah, chapter 32, verse 17.',
    );
    expect(refs).toContain('Romans 8:33-34');
    expect(refs).toContain('John 3:18-19');
    expect(refs).toContain('Psalm 24:1');
    expect(refs).toContain('Isaiah 32:17');
  });

  it('parses MM:SS and HH:MM:SS timestamps from deck REF lines', () => {
    expect(parseRefTimestampSeconds('Justification — 05:03–06:07; 07:06–08:16')).toBe(303);
    expect(parseRefTimestampSeconds('Lesson — 01:02:05')).toBe(3725);
    expect(parseRefTimestampSeconds('No timestamp here')).toBe(0);
  });
});

describe('local deterministic embeddings', () => {
  it('produces L2-normalized 1536-dim vectors with semantic overlap', () => {
    const a = computeLocalHashEmbedding('justification criminal on the cross acquittal Romans 8:33');
    const b = computeLocalHashEmbedding('criminal on the cross illustrates justification acquittal');
    const c = computeLocalHashEmbedding('kubernetes pod autoscaler container metrics yaml');
    expect(a).toHaveLength(EMBEDDING_DIM);
    const norm = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 3);
    const dot = (u: number[], v: number[]) => u.reduce((s, x, i) => s + x * v[i], 0);
    expect(dot(a, b)).toBeGreaterThan(dot(a, c) + 0.25);
  });
});

describe('pipeline chunk enrichment & ingestion', () => {
  it('enriches all pipeline chunks with valid manifest deck_ids and timestamps', () => {
    const manifest = JSON.parse(readFileSync(join(REPO, '.pipeline-out/manifest.json'), 'utf8')) as {
      decks: Array<{ id: string }>;
    };
    const validDecks = new Set(manifest.decks.map((d) => d.id));
    const { chunks, searchDocs, lessonCatalog } = buildEnrichedChunks({ repoRoot: REPO });

    expect(chunks.length).toBeGreaterThan(5000);
    expect(searchDocs.length).toBe(chunks.length);
    expect(lessonCatalog.length).toBeGreaterThan(100);

    for (const c of chunks) {
      expect(validDecks.has(c.deck_id)).toBe(true);
      expect(c.timestamp_start).toBeGreaterThanOrEqual(0);
      expect(c.lesson_number).toBeGreaterThan(0);
      expect(c.lesson_title.length).toBeGreaterThan(0);
    }

    // Verify Nationals Theme Challenge URL-only SOURCE refs keep clean lesson titles & timestamps.
    const byQid = new Map(
      chunks
        .filter((c) => c.chunk_kind === 'quiz-question' && typeof c.metadata.questionId === 'string')
        .map((c) => [c.metadata.questionId as string, c]),
    );
    expect(byQid.get('q_bb990497145cc0fb')?.timestamp_start).toBe(4224);
    expect(byQid.get('q_bb990497145cc0fb')?.metadata.ref).toBe(
      'Nationals video - 01:10:24-01:10:49; Source: <https://www.christianevents.com.ng/>',
    );
    expect(byQid.get('q_71f50069d499342e')?.timestamp_start).toBe(3861);
    expect(byQid.get('q_262d3d7889052a26')?.lesson_title).toBe('Discipleship Nationals - Theme Challenge');
    expect(byQid.get('q_262d3d7889052a26')?.timestamp_start).toBe(0);
    expect(byQid.get('q_7c1691400903f8f3')?.lesson_title).toBe('Discipleship Nationals - Theme Challenge');
    expect(byQid.get('q_7c1691400903f8f3')?.timestamp_start).toBe(0);
  });

  it('upserts embedded chunks in batches to Supabase REST API', async () => {
    const requests: Array<{ url: string; count: number; hasVector: boolean }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body ?? '[]')) as Array<{ embedding: string }>;
      requests.push({
        url: String(input),
        count: body.length,
        hasVector: body.every((r) => typeof r.embedding === 'string' && r.embedding.startsWith('[')),
      });
      return new Response(null, { status: 201 });
    };

    const sampleRows = Array.from({ length: 5 }, (_, i) => ({
      id: `c_000000000000000${i}`,
      chunk_kind: 'transcript' as const,
      deck_id: 'deck_3c5dcd65aed307d2',
      legacy_deck_id: 'd-discipleship-experience-section-1-soteriology',
      lesson_id: 'section-01-justification',
      lesson_number: 5,
      lesson_title: 'Justification',
      source_file: 'transcripts/Section 1 Sotoriology/JUSTIFICATION.md',
      timestamp_start: i * 60,
      timestamp_end: (i + 1) * 60,
      scripture_refs: ['Romans 8:33-34'],
      content: `Sample grounded content ${i}`,
      metadata: {},
      embedding: computeLocalHashEmbedding(`Sample grounded content ${i}`),
    }));

    const res = await upsertChunksToSupabase(sampleRows, {
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-test-key',
      batchSize: 2,
      fetcher: mockFetch,
    });
    expect(res).toEqual({ upserted: 5, batches: 3 });
    expect(requests.map((r) => r.count)).toEqual([2, 2, 1]);
    expect(requests.every((r) => r.hasVector && r.url.includes('/rest/v1/content_chunks'))).toBe(true);
  });

  it('prunes stale chunk IDs from Supabase when active corpus exceeds safety threshold', async () => {
    const activeIds = Array.from({ length: 120 }, (_, i) => `c_active_${i}`);
    const deletedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'GET') {
        const rows = [...activeIds.map((id) => ({ id })), { id: 'c_stale_old_1' }, { id: 'c_stale_old_2' }];
        return new Response(JSON.stringify(rows), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 200 });
    };

    const res = await pruneStaleChunksInSupabase(activeIds, {
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-test-key',
      fetcher: mockFetch,
    });
    expect(res).toEqual({ pruned: 2 });
    expect(deletedUrls).toEqual([
      'https://example.supabase.co/rest/v1/content_chunks?id=in.(c_stale_old_1,c_stale_old_2)',
    ]);
  });

  it('caches embeddings across repeated runs', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'discipleos-ingest-cache-'));
    try {
      const cachePath = join(tmp, 'cache.json');
      const first = await runIngestion({
        repoRoot: REPO,
        provider: 'local-hash',
        dryRun: true,
        writeArtifacts: true,
        cachePath,
      });
      expect(first.embeddedFresh).toBe(first.totalChunks);
      expect(first.embeddedFromCache).toBe(0);

      const second = await runIngestion({
        repoRoot: REPO,
        provider: 'local-hash',
        dryRun: true,
        writeArtifacts: false,
        cachePath,
      });
      expect(second.embeddedFresh).toBe(0);
      expect(second.embeddedFromCache).toBe(second.totalChunks);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
