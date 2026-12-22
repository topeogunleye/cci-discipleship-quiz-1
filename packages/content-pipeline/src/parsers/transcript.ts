import { contentHash, type TranscriptCue } from '../schema.js';

export function srtTimeToMs(s: string): number {
  const m = /^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(s.trim());
  if (!m) throw new Error(`invalid SRT timestamp: ${s}`);
  return (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4];
}

export function shortTimeToMs(s: string): number {
  const parts = s.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p))) throw new Error(`invalid timestamp: ${s}`);
  return parts.reduce((acc, p) => acc * 60 + p, 0) * 1000;
}

/** Parse legacy .srt files (transcript/ directory). */
export function parseSrt(text: string): TranscriptCue[] {
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const cues: TranscriptCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim());
    const ts = lines.find((l) => l.includes('-->'));
    if (!ts) continue;
    const [start, end] = ts.split('-->').map((t) => t.trim().replace(/\s*\(.*\)$/, ''));
    const body = lines.slice(lines.indexOf(ts) + 1).join(' ').trim();
    const sm = /^(Speaker\s*\d+|[A-Za-z][\w .'-]{0,40}):\s*(.*)$/.exec(body);
    cues.push({
      index: cues.length,
      startMs: srtTimeToMs(start),
      endMs: srtTimeToMs(end),
      speaker: sm ? sm[1] : null,
      text: sm ? sm[2] : body,
    });
  }
  return cues;
}

/** Parse section transcripts (transcripts/ directory) with **Speaker** *[mm:ss]*: text lines. */
export function parseMarkdownTranscript(text: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];
  const re = /^\*\*(.+?)\*\*\s*\*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\*:\s*(.*)$/;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = re.exec(line.trim());
    if (!m) continue;
    cues.push({
      index: cues.length,
      startMs: shortTimeToMs(m[2]),
      endMs: cues.length ? shortTimeToMs(m[2]) : shortTimeToMs(m[2]), // end set below
      speaker: m[1],
      text: m[3],
    });
    if (cues.length > 1) cues[cues.length - 2].endMs = cues[cues.length - 1].startMs;
  }
  return cues;
}

/** Chunk a transcript into citation-ready passages with stable hash IDs. */
export function chunkTranscript(transcriptId: string, cues: TranscriptCue[], targetWords = 150): Array<{
  id: string; lessonIndex: number; text: string; startMs: number; endMs: number; speaker: string | null; cueIndex: number;
}> {
  const chunks: Array<{
    id: string; lessonIndex: number; text: string; startMs: number; endMs: number; speaker: string | null; cueIndex: number;
  }> = [];
  let group: TranscriptCue[] = [];
  const flush = () => {
    if (!group.length) return;
    const first = group[0];
    const last = group[group.length - 1];
    const text = group.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
    const id = contentHash('c', {
      transcriptId,
      startMs: first.startMs,
      endMs: last.endMs,
      text,
    });
    chunks.push({
      id,
      lessonIndex: chunks.length,
      text,
      startMs: first.startMs,
      endMs: last.endMs,
      speaker: first.speaker,
      cueIndex: first.index,
    });
    group = [];
  };
  let words = 0;
  for (const cue of cues) {
    group.push(cue);
    words += cue.text.split(/\s+/).length;
    if (words >= targetWords) { flush(); words = 0; }
  }
  flush();
  return chunks;
}
