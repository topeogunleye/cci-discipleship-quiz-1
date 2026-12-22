/**
 * Content loaders for pipeline artifacts (.pipeline-out copied into /content at build time).
 * The v2 app renders from versioned pipeline artifacts and caches offline search docs
 * in IndexedDB so the Rust/WASM BM25 fallback works with zero network.
 */
import { loadSearchDocs, saveSearchDocs } from './lib/studyCore';
import type { DeckQuestion, TutorSearchDoc } from './lib/tutorClient';

export interface DeckSummary {
  id: string;
  legacyDeckId: string;
  title: string;
  sourceFile: string;
  curriculum: string | null;
  questions: number;
}

export interface PipelineManifest {
  schemaVersion: 2;
  generatedAt: string;
  sourceFingerprint: string;
  counts: Record<string, number>;
  decks: DeckSummary[];
}

export interface DeckArtifactPayload {
  header: { schemaVersion: 2; artifactType: 'deck' };
  deck: {
    id: string;
    title: string;
    sourceFile: string;
    curriculum: string | null;
    questions: DeckQuestion[];
  };
}

export async function loadManifest(url = '/content/manifest.json'): Promise<PipelineManifest> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load manifest: ${res.status}`);
  const json = await res.json();
  if (json.schemaVersion !== 2) throw new Error(`unsupported manifest schemaVersion: ${json.schemaVersion}`);
  return json;
}

export async function loadDeckArtifact(deckId: string, baseUrl = '/content/decks'): Promise<DeckArtifactPayload> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(deckId)}.json`);
  if (!res.ok) throw new Error(`failed to load deck ${deckId}: ${res.status}`);
  const json = (await res.json()) as DeckArtifactPayload;
  if (json.header?.schemaVersion !== 2) throw new Error(`unsupported deck schemaVersion for ${deckId}`);
  return json;
}

export async function loadTutorSearchCorpus(
  url = '/content/tutor-search-docs.json',
): Promise<TutorSearchDoc[]> {
  try {
    const res = await fetch(url);
    if (res.ok) {
      const docs = (await res.json()) as TutorSearchDoc[];
      if (Array.isArray(docs) && docs.length > 0) {
        if (typeof indexedDB !== 'undefined') {
          await saveSearchDocs(docs).catch(() => {});
        }
        return docs;
      }
    }
  } catch {
    // Offline or unreachable — fall back to IndexedDB cache below.
  }

  if (typeof indexedDB !== 'undefined') {
    const cached = await loadSearchDocs().catch(() => null);
    if (cached && cached.length > 0) return cached as TutorSearchDoc[];
  }
  return [];
}
