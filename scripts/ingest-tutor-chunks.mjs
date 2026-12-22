#!/usr/bin/env node
/**
 * Thin CLI entrypoint for embedding & ingesting all chunks produced by
 * packages/content-pipeline into Supabase pgvector (public.content_chunks).
 *
 * Examples:
 *   node scripts/ingest-tutor-chunks.mjs --dry-run --provider local-hash
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... OPENAI_API_KEY=... node scripts/ingest-tutor-chunks.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = resolve(root, 'packages/content-pipeline/dist/ingest-cli.js');

if (!existsSync(cliPath)) {
  const build = spawnSync('npm', ['run', 'build', '-w', '@discipleos/content-pipeline'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const run = spawnSync(process.execPath, [cliPath, '--repo', root, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(run.status ?? 0);
