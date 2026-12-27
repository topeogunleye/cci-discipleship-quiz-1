import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const pipelineOutDir = path.join(repoRoot, '.pipeline-out');
const repoContentDir = path.join(repoRoot, 'content');

interface TranscriptIndexItem {
  id: string;
  title: string;
  section: string | null;
  format: 'srt' | 'markdown-timestamped';
  cueCount: number;
  videoId: string | null;
  legacyDeckId: string | null;
}

function normalizeTitleKey(raw: string): string {
  return raw
    .replace(/\.mp4$/i, '')
    .replace(/Celebration Church International/gi, '')
    .replace(/LMS/gi, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

function buildTranscriptIndex(): TranscriptIndexItem[] {
  const transcriptsDir = path.join(pipelineOutDir, 'transcripts');
  if (!fs.existsSync(transcriptsDir)) return [];

  const videosPath = path.join(repoContentDir, 'lesson-videos.json');
  const videoMapPath = path.join(repoContentDir, 'lesson-transcripts.json');
  const videos: Array<{ id: string; deckId: string; title: string }> = fs.existsSync(videosPath)
    ? JSON.parse(fs.readFileSync(videosPath, 'utf8')).videos ?? []
    : [];
  const srtLinks: Array<{ videoId: string; file: string }> = fs.existsSync(videoMapPath)
    ? JSON.parse(fs.readFileSync(videoMapPath, 'utf8')).transcripts ?? []
    : [];

  const videoById = new Map(videos.map((v) => [v.id, v]));
  const videoBySrtStem = new Map(
    srtLinks.map((entry) => [entry.file.replace(/\.srt$/i, ''), entry.videoId]),
  );
  const videoByTitle = new Map(videos.map((v) => [normalizeTitleKey(v.title), v]));

  const items: TranscriptIndexItem[] = [];
  for (const file of fs.readdirSync(transcriptsDir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(transcriptsDir, file), 'utf8'));
      const t = parsed.transcript;
      if (!t || !t.id) continue;

      let matchedVideoId: string | null = videoBySrtStem.get(t.title) ?? null;
      let matchedDeckId: string | null = matchedVideoId
        ? videoById.get(matchedVideoId)?.deckId ?? null
        : null;

      if (!matchedVideoId) {
        const key = normalizeTitleKey(t.title);
        const byTitle = videoByTitle.get(key);
        if (byTitle) {
          matchedVideoId = byTitle.id;
          matchedDeckId = byTitle.deckId;
        }
      }

      items.push({
        id: t.id,
        title: t.title,
        section: t.section ?? null,
        format: t.format,
        cueCount: Array.isArray(t.cues) ? t.cues.length : 0,
        videoId: matchedVideoId,
        legacyDeckId: matchedDeckId,
      });
    } catch {
      // Skip malformed transcript file
    }
  }

  // Prefer markdown-timestamped first (paragraph cues), then alphabetical title
  items.sort((a, b) => {
    if (a.format !== b.format) return a.format === 'markdown-timestamped' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return items;
}

function pipelineContentPlugin(): Plugin {
  let cachedIndexJson: string | null = null;
  const getIndexJson = () => {
    if (!cachedIndexJson) {
      cachedIndexJson = JSON.stringify(buildTranscriptIndex());
    }
    return cachedIndexJson;
  };

  const serveContentMiddleware = (
    req: { url?: string },
    res: {
      statusCode: number;
      setHeader: (k: string, v: string) => void;
      end: (body: string | Buffer) => void;
    },
    next: () => void,
  ) => {
    const rawUrl = req.url ?? '';
    const pathname = rawUrl.split('?')[0];
    const normalizedBase = (process.env.VITE_BASE_PATH || '/').replace(/\/?$/, '/');
    const contentPrefix = `${normalizedBase}content/`;
    const matchedPrefix = pathname.startsWith(contentPrefix)
      ? contentPrefix
      : pathname.startsWith('/content/')
        ? '/content/'
        : null;
    if (!matchedPrefix) return next();

    const rel = decodeURIComponent(pathname.slice(matchedPrefix.length));
    if (rel.includes('..')) {
      res.statusCode = 400;
      res.end('Invalid path');
      return;
    }

    if (rel === 'transcript-index.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(getIndexJson());
      return;
    }

    const candidates = [path.join(pipelineOutDir, rel), path.join(repoContentDir, rel)];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(fs.readFileSync(filePath));
        return;
      }
    }

    next();
  };

  return {
    name: 'discipleos-pipeline-content',
    configureServer(server) {
      server.middlewares.use(serveContentMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveContentMiddleware);
    },
    closeBundle() {
      const outContentDir = path.join(__dirname, 'dist', 'content');
      if (!fs.existsSync(path.join(__dirname, 'dist'))) return;
      fs.mkdirSync(outContentDir, { recursive: true });

      const copyIfExists = (src: string, dest: string) => {
        if (!fs.existsSync(src)) return;
        fs.cpSync(src, dest, { recursive: true });
      };

      copyIfExists(path.join(pipelineOutDir, 'manifest.json'), path.join(outContentDir, 'manifest.json'));
      copyIfExists(path.join(pipelineOutDir, 'decks'), path.join(outContentDir, 'decks'));
      copyIfExists(path.join(pipelineOutDir, 'curricula'), path.join(outContentDir, 'curricula'));
      copyIfExists(path.join(pipelineOutDir, 'transcripts'), path.join(outContentDir, 'transcripts'));
      copyIfExists(
        path.join(pipelineOutDir, 'tutor-search-docs.json'),
        path.join(outContentDir, 'tutor-search-docs.json'),
      );
      copyIfExists(
        path.join(repoContentDir, 'lesson-videos.json'),
        path.join(outContentDir, 'lesson-videos.json'),
      );
      copyIfExists(
        path.join(repoContentDir, 'lesson-transcripts.json'),
        path.join(outContentDir, 'lesson-transcripts.json'),
      );
      fs.writeFileSync(path.join(outContentDir, 'transcript-index.json'), getIndexJson());

      // Inject emitted Vite bundle assets (/assets/*.js, *.css, *.wasm) into dist/sw.js
      // so first-visit offline reloads never fail with HTTP 503 on shell bundles.
      const distDir = path.join(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const assetsDir = path.join(distDir, 'assets');
      if (fs.existsSync(swPath) && fs.existsSync(assetsDir)) {
        const emittedAssets = fs
          .readdirSync(assetsDir)
          .filter((name) => fs.statSync(path.join(assetsDir, name)).isFile())
          .sort()
          .map((name) => `assets/${name}`);
        const placeholder = 'const BUILD_SHELL_ASSETS = [];';
        const swSource = fs.readFileSync(swPath, 'utf8');
        if (!swSource.includes(placeholder)) {
          throw new Error('apps/web/public/sw.js is missing BUILD_SHELL_ASSETS placeholder');
        }
        const updatedSw = swSource.replace(
          placeholder,
          `const BUILD_SHELL_ASSETS = ${JSON.stringify(emittedAssets)};`,
        );
        fs.writeFileSync(swPath, updatedSw);
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), pipelineContentPlugin()],
  server: { port: 5173 },
  preview: { port: 4173 },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          supabase: ['@supabase/supabase-js'],
          capacitor: [
            '@capacitor/core',
            '@capacitor/app',
            '@capacitor/filesystem',
            '@capacitor/share',
          ],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['study_core'],
  },
});
