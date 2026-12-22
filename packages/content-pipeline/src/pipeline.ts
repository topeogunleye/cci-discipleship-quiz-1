import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, basename, extname } from 'node:path';
import { z } from 'zod';
import {
  ArtifactHeader,
  ChunkIndexArtifact,
  CurriculumArtifact,
  DeckArtifact,
  TranscriptArtifact,
  contentHash,
  normalizeForHash,
  type QuizQuestion,
  type TextChunk,
  type TranscriptCue,
} from './schema.js';
import { parseDeckText, deckIdFor } from './parsers/deck.js';
import { parseEpisodes, chunkQuestion } from './parsers/curriculum.js';
import { parseSrt, parseMarkdownTranscript, chunkTranscript } from './parsers/transcript.js';
import { legacyDeckId, legacyCardId } from './legacy-ids.js';

export interface PipelineOptions {
  repoRoot: string;
  outDir: string;
  generatedAt?: string;
}

export interface CurriculumSummary {
  id: string;
  decks: number;
  questions: number;
  episodes: number;
}

export interface DeckSummary {
  id: string;
  legacyDeckId: string;
  title: string;
  sourceFile: string;
  curriculum: string | null;
  questions: number;
}

export interface PipelineSummary {
  generatedAt: string;
  curricula: CurriculumSummary[];
  decks: DeckSummary[];
  totals: {
    decks: number;
    questions: number;
    episodes: number;
    transcripts: number;
    chunks: number;
    quizChunks: number;
    transcriptChunks: number;
    legacyAliases: number;
  };
  errors: string[];
  warnings: string[];
  duplicateQuestionIds: string[];
  duplicateChunkIds: string[];
}

export interface LegacyAlias {
  legacyDeckId: string;
  legacyCardId: string;
  questionId: string;
  deckId: string;
  title: string;
}

const GENERATOR = '@discipleos/content-pipeline@0.1.0';

function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function walk(dir: string, filter: (name: string) => boolean): string[] {
  const out: string[] = [];
  if (!statSync(dir).isDirectory()) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, filter));
    else if (filter(name)) out.push(p);
  }
  return out;
}

function header(artifactType: ArtifactHeader['artifactType'], fingerprint: string, generatedAt: string): ArtifactHeader {
  return { schemaVersion: 2, artifactType, generatedAt, generator: GENERATOR, sourceFingerprint: fingerprint };
}

export function runPipeline(opts: PipelineOptions): PipelineSummary {
  const root = opts.repoRoot;
  const outDir = opts.outDir;
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const errors: string[] = [];
  const warnings: string[] = [];
  const decks: DeckArtifact[] = [];
  const curricula: CurriculumArtifact[] = [];
  const transcripts: TranscriptArtifact[] = [];
  const chunks: TextChunk[] = [];
  const legacyAliases: LegacyAlias[] = [];
  const deckSummaries: DeckSummary[] = [];
  const curriculumSummaries: CurriculumSummary[] = [];

  // ---- 1. Section decks (decks/manifest.json) ---------------------------
  const decksDir = join(root, 'decks');
  const manifestPath = join(decksDir, 'manifest.json');
  let manifest: string[] = [];
  if (existsSync(manifestPath)) {
    manifest = JSON.parse(readText(manifestPath));
  } else {
    warnings.push('decks/manifest.json missing; scanning decks/*.txt');
    manifest = readdirSync(decksDir).filter((n) => n.endsWith('.txt')).sort();
  }
  for (const file of manifest) {
    const abs = join(decksDir, file);
    const text = readText(abs);
    const rel = relative(root, abs).replace(/\\/g, '/');
    const parsed = parseDeckText({ text, sourceFile: rel, deckId: '', curriculum: null, fallbackTitle: basename(file, '.txt') });
    errors.push(...parsed.errors);
    warnings.push(...parsed.warnings);
    for (const deck of parsed.decks) {
      const id = deckIdFor(rel, deck.title);
      const questions = deck.questions.map((q) => ({ ...q, deckId: id }));
      const fp = sha256(text);
      const artifact = DeckArtifact.parse({
        header: header('deck', fp, generatedAt),
        deck: { id, title: deck.title, sourceFile: rel, curriculum: null, questions },
      });
      decks.push(artifact);
      deckSummaries.push({ id, legacyDeckId: legacyDeckId(deck.title), title: deck.title, sourceFile: rel, curriculum: null, questions: questions.length });
      for (const q of questions) {
        chunks.push(chunkQuestion(q));
        legacyAliases.push({ legacyDeckId: legacyDeckId(deck.title), legacyCardId: legacyCardId(deck.title, q.lessonIndex), questionId: q.id, deckId: id, title: deck.title });
      }
    }
  }

  // ---- 2. Curricula (curricula/<id>/{quiz.txt,episodes.json,edition.json}) -
  const curriculaDir = join(root, 'curricula');
  for (const curriculumId of readdirSync(curriculaDir).sort()) {
    const dir = join(curriculaDir, curriculumId);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    const quizPath = join(dir, 'quiz.txt');
    const episodesPath = join(dir, 'episodes.json');
    const editionPath = join(dir, 'edition.json');
    let episodes: CurriculumArtifact['curriculum']['episodes'] = [];
    let edition: CurriculumArtifact['curriculum']['edition'] = null;
    const sourceParts: string[] = [];

    if (existsSync(quizPath)) sourceParts.push(readText(quizPath));
    if (existsSync(episodesPath)) {
      const raw = readText(episodesPath);
      sourceParts.push(raw);
      const ep = parseEpisodes(raw);
      episodes = ep.episodes;
      errors.push(...ep.errors);
    } else {
      warnings.push(`curricula/${curriculumId}: episodes.json missing`);
    }
    if (existsSync(editionPath)) {
      const raw = readText(editionPath);
      sourceParts.push(raw);
      const e = JSON.parse(raw);
      if (typeof e.videoId === 'string' && typeof e.title === 'string') edition = { videoId: e.videoId, title: e.title };
      else errors.push(`curricula/${curriculumId}/edition.json: expected {videoId, title}`);
    }

    const deckIds: string[] = [];
    let qCount = 0;
    if (existsSync(quizPath)) {
      const text = readText(quizPath);
      const rel = relative(root, quizPath).replace(/\\/g, '/');
      const parsed = parseDeckText({ text, sourceFile: rel, deckId: '', curriculum: curriculumId, fallbackTitle: curriculumId });
      errors.push(...parsed.errors);
      warnings.push(...parsed.warnings);
      for (const deck of parsed.decks) {
        const id = deckIdFor(rel, deck.title);
        const questions = deck.questions.map((q) => ({ ...q, deckId: id }));
        const fp = sha256(text);
        const artifact = DeckArtifact.parse({
          header: header('deck', fp, generatedAt),
          deck: { id, title: deck.title, sourceFile: rel, curriculum: curriculumId, questions },
        });
        decks.push(artifact);
        deckIds.push(id);
        qCount += questions.length;
        deckSummaries.push({ id, legacyDeckId: legacyDeckId(deck.title), title: deck.title, sourceFile: rel, curriculum: curriculumId, questions: questions.length });
        for (const q of questions) {
          chunks.push(chunkQuestion(q));
          legacyAliases.push({ legacyDeckId: legacyDeckId(deck.title), legacyCardId: legacyCardId(deck.title, q.lessonIndex), questionId: q.id, deckId: id, title: deck.title });
        }
      }
    } else {
      warnings.push(`curricula/${curriculumId}: quiz.txt missing`);
    }

    const artifact = CurriculumArtifact.parse({
      header: header('curriculum', sha256(sourceParts.join('\n')), generatedAt),
      curriculum: { id: curriculumId, edition, episodes, decks: deckIds },
    });
    curricula.push(artifact);
    curriculumSummaries.push({ id: curriculumId, decks: deckIds.length, questions: qCount, episodes: episodes.length });
  }

  // ---- 3. Section transcripts (transcripts/Section N .../*.md) -----------
  const transcriptsDir = join(root, 'transcripts');
  if (existsSync(transcriptsDir)) {
    for (const mdPath of walk(transcriptsDir, (n) => n.endsWith('.md'))) {
      const text = readText(mdPath);
      const rel = relative(root, mdPath).replace(/\\/g, '/');
      const section = rel.split('/')[1] ?? null;
      const titleMatch = /^#\s+(.+)$/m.exec(text);
      const title = titleMatch ? titleMatch[1].trim() : basename(mdPath, '.md');
      const cues: TranscriptCue[] = parseMarkdownTranscript(text);
      if (!cues.length) warnings.push(`${rel}: no timestamped cues found`);
      const id = contentHash('t', { rel });
      const artifact = TranscriptArtifact.parse({
        header: header('transcript', sha256(text), generatedAt),
        transcript: { id, sourceFile: rel, section, title, format: 'markdown-timestamped', cues },
      });
      transcripts.push(artifact);
      for (const c of chunkTranscript(id, cues)) {
        chunks.push({
          id: c.id,
          lessonIndex: c.lessonIndex,
          kind: 'transcript',
          text: c.text,
          citations: [{ sourceFile: rel, line: c.cueIndex, startMs: c.startMs, endMs: c.endMs, speaker: c.speaker }],
          questionId: null,
          transcriptId: id,
        });
      }
    }
  }

  // ---- 4. Legacy SRT transcripts (transcript/*.srt) ----------------------
  const srtDir = join(root, 'transcript');
  if (existsSync(srtDir)) {
    for (const srtPath of readdirSync(srtDir).filter((n) => n.endsWith('.srt')).sort()) {
      const abs = join(srtDir, srtPath);
      const text = readText(abs);
      const rel = relative(root, abs).replace(/\\/g, '/');
      let cues: TranscriptCue[] = [];
      try {
        cues = parseSrt(text);
      } catch (e) {
        errors.push(`${rel}: ${(e as Error).message}`);
      }
      const id = contentHash('t', { rel });
      const artifact = TranscriptArtifact.parse({
        header: header('transcript', sha256(text), generatedAt),
        transcript: { id, sourceFile: rel, section: null, title: basename(srtPath, '.srt'), format: 'srt', cues },
      });
      transcripts.push(artifact);
      for (const c of chunkTranscript(id, cues)) {
        chunks.push({
          id: c.id,
          lessonIndex: c.lessonIndex,
          kind: 'transcript',
          text: c.text,
          citations: [{ sourceFile: rel, line: c.cueIndex, startMs: c.startMs, endMs: c.endMs, speaker: c.speaker }],
          questionId: null,
          transcriptId: id,
        });
      }
    }
  }

  // ---- 5. Validate & detect duplicate IDs --------------------------------
  const qSeen = new Set<string>();
  const dupQ = new Set<string>();
  for (const d of decks) for (const q of d.deck.questions) {
    if (qSeen.has(q.id)) dupQ.add(q.id);
    qSeen.add(q.id);
  }
  const cSeen = new Set<string>();
  const dupC = new Set<string>();
  for (const c of chunks) {
    if (cSeen.has(c.id)) dupC.add(c.id);
    cSeen.add(c.id);
  }

  const quizChunks = chunks.filter((c) => c.kind === 'quiz-question').length;
  const transcriptChunks = chunks.filter((c) => c.kind === 'transcript').length;
  const totalFingerprint = sha256(
    [...decks.map((d) => d.header.sourceFingerprint), ...curricula.map((c) => c.header.sourceFingerprint), ...transcripts.map((t) => t.header.sourceFingerprint)].join(''),
  );
  const chunkIndex = ChunkIndexArtifact.parse({
    header: header('chunk-index', totalFingerprint, generatedAt),
    chunks,
  });

  // ---- 6. Write artifacts ------------------------------------------------
  mkdirSync(outDir, { recursive: true });
  const write = (rel: string, data: unknown) => {
    const p = join(outDir, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
  };
  for (const d of decks) write(`decks/${d.deck.id}.json`, d);
  for (const c of curricula) write(`curricula/${c.curriculum.id}.json`, c);
  for (const t of transcripts) write(`transcripts/${t.transcript.id}.json`, t);
  write('chunks.json', chunkIndex);
  write('legacy-aliases.json', {
    schemaVersion: 2,
    generatedAt,
    description: 'Maps v1 composite card IDs (deckId.qN) to v2 deterministic content-hash question IDs. Use for one-time progress migration.',
    aliases: legacyAliases,
  });
  write('manifest.json', {
    schemaVersion: 2,
    generatedAt,
    generator: GENERATOR,
    sourceFingerprint: totalFingerprint,
    counts: {
      decks: decks.length,
      questions: decks.reduce((n, d) => n + d.deck.questions.length, 0),
      curricula: curricula.length,
      episodes: curricula.reduce((n, c) => n + c.curriculum.episodes.length, 0),
      transcripts: transcripts.length,
      chunks: chunks.length,
      quizChunks,
      transcriptChunks,
      legacyAliases: legacyAliases.length,
    },
    decks: deckSummaries,
    curricula: curriculumSummaries,
  });

  return {
    generatedAt,
    curricula: curriculumSummaries,
    decks: deckSummaries,
    totals: {
      decks: decks.length,
      questions: deckSummaries.reduce((n, d) => n + d.questions, 0),
      episodes: curricula.reduce((n, c) => n + c.curriculum.episodes.length, 0),
      transcripts: transcripts.length,
      chunks: chunks.length,
      quizChunks,
      transcriptChunks,
      legacyAliases: legacyAliases.length,
    },
    errors,
    warnings,
    duplicateQuestionIds: [...dupQ],
    duplicateChunkIds: [...dupC],
  };
}
