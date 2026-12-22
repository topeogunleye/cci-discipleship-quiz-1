/**
 * Minimal manifest loader for pipeline artifacts. The v2 app renders from
 * .pipeline-out/manifest.json (copied into the app at build time), never from
 * v1's runtime starter-decks.
 */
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

export async function loadManifest(url = '/content/manifest.json'): Promise<PipelineManifest> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load manifest: ${res.status}`);
  const json = await res.json();
  if (json.schemaVersion !== 2) throw new Error(`unsupported manifest schemaVersion: ${json.schemaVersion}`);
  return json;
}
