/**
 * Content loaders for pipeline artifacts (.pipeline-out served/bundled at /content).
 * The v2 app renders from versioned pipeline artifacts and caches offline search docs
 * in IndexedDB so the Rust/WASM BM25 fallback works with zero network.
 */
import { loadSearchDocs, saveSearchDocs } from './lib/studyCore';
import { apiUrl } from './lib/apiBase';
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

export interface LessonVideoEntry {
  id: string;
  deckId: string;
  title: string;
  objectKey: string;
  group?: string;
}

export interface LessonVideosCatalog {
  schemaVersion: number;
  videos: LessonVideoEntry[];
}

export interface CurriculumEpisode {
  videoId: string;
  title: string;
  meta?: {
    series?: string;
    speaker?: string;
    playlistId?: string;
    parts?: Record<string, string>;
  };
}

export interface CurriculumPayload {
  header: { schemaVersion: 2; artifactType: 'curriculum' };
  curriculum: {
    id: string;
    edition: { videoId: string; title: string } | null;
    episodes: CurriculumEpisode[];
    decks: string[];
  };
}

export interface TranscriptCue {
  index: number;
  startMs: number;
  endMs: number;
  speaker: string | null;
  text: string;
}

export interface TranscriptArtifactPayload {
  header: { schemaVersion: 2; artifactType: 'transcript' };
  transcript: {
    id: string;
    sourceFile: string;
    section: string | null;
    title: string;
    format: 'srt' | 'markdown-timestamped';
    cues: TranscriptCue[];
  };
}

export interface TranscriptIndexEntry {
  id: string;
  title: string;
  section: string | null;
  format: 'srt' | 'markdown-timestamped';
  cueCount: number;
  videoId: string | null;
  legacyDeckId: string | null;
}

const deckCache = new Map<string, DeckArtifactPayload>();
const transcriptCache = new Map<string, TranscriptArtifactPayload>();

const APP_BASE_URL = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) ||
  '/'
).replace(/\/?$/, '/');

export function contentUrl(relPath: string): string {
  return `${APP_BASE_URL}content/${relPath.replace(/^\/+/, '')}`;
}

export async function loadManifest(url = contentUrl('manifest.json')): Promise<PipelineManifest> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load manifest: ${res.status}`);
  const json = await res.json();
  if (json.schemaVersion !== 2) {
    throw new Error(`unsupported manifest schemaVersion: ${json.schemaVersion}`);
  }
  return json;
}

export async function loadDeckArtifact(
  deckId: string,
  baseUrl = contentUrl('decks'),
): Promise<DeckArtifactPayload> {
  const hit = deckCache.get(deckId);
  if (hit) return hit;
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(deckId)}.json`);
  if (!res.ok) throw new Error(`failed to load deck ${deckId}: ${res.status}`);
  const json = (await res.json()) as DeckArtifactPayload;
  if (json.header?.schemaVersion !== 2) {
    throw new Error(`unsupported deck schemaVersion for ${deckId}`);
  }
  deckCache.set(deckId, json);
  return json;
}

export async function loadLessonVideos(
  url = contentUrl('lesson-videos.json'),
): Promise<LessonVideoEntry[]> {
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = (await res.json()) as LessonVideosCatalog;
    return Array.isArray(json.videos) ? json.videos : [];
  } catch {
    return [];
  }
}

export async function loadCurricula(
  ids: string[] = ['triumph30', 'plug-podcast', 'discipleship-nationals'],
): Promise<Record<string, CurriculumPayload['curriculum']>> {
  const result: Record<string, CurriculumPayload['curriculum']> = {};
  await Promise.all(
    ids.map(async (id) => {
      try {
        const res = await fetch(contentUrl(`curricula/${encodeURIComponent(id)}.json`));
        if (!res.ok) return;
        const json = (await res.json()) as CurriculumPayload;
        if (json.curriculum) result[id] = json.curriculum;
      } catch {
        // Offline or missing curriculum — non-fatal
      }
    }),
  );
  return result;
}

export async function loadTranscriptIndex(
  url = contentUrl('transcript-index.json'),
): Promise<TranscriptIndexEntry[]> {
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = (await res.json()) as TranscriptIndexEntry[];
    return Array.isArray(json) ? json : [];
  } catch {
    return [];
  }
}

export async function loadTranscriptArtifact(
  transcriptId: string,
  baseUrl = contentUrl('transcripts'),
): Promise<TranscriptArtifactPayload> {
  const hit = transcriptCache.get(transcriptId);
  if (hit) return hit;
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(transcriptId)}.json`);
  if (!res.ok) throw new Error(`failed to load transcript ${transcriptId}: ${res.status}`);
  const json = (await res.json()) as TranscriptArtifactPayload;
  transcriptCache.set(transcriptId, json);
  return json;
}

export async function loadTutorSearchCorpus(
  url = contentUrl('tutor-search-docs.json'),
): Promise<TutorSearchDoc[]> {
  try {
    const res = await fetch(url);
    if (res.ok) {
      const docs = (await res.json()) as TutorSearchDoc[];
      if (Array.isArray(docs) && docs.length > 0) {
        if (typeof indexedDB !== 'undefined') {
          // Persist asynchronously so multi-MB IndexedDB writes never block cold-start rendering.
          void saveSearchDocs(docs).catch(() => {});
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

export async function loadLessonTranscriptMap(
  url = contentUrl('lesson-transcripts.json'),
): Promise<Record<string, string>> {
  try {
    const res = await fetch(url);
    if (!res.ok) return {};
    const json = (await res.json()) as {
      transcripts?: Array<{ videoId?: string; file?: string }>;
    };
    const out: Record<string, string> = {};
    for (const entry of json.transcripts ?? []) {
      if (entry.videoId && entry.file) {
        out[entry.videoId] = apiUrl(
          `/transcript/${encodeURIComponent(entry.file.replace(/\.srt$/i, '.vtt'))}`,
        );
      }
    }
    return out;
  } catch {
    return {};
  }
}
