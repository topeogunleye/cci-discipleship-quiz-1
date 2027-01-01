#!/usr/bin/env node
import { resolve } from 'node:path';
import { runIngestion } from './ingest.js';
function printHelp() {
    console.log(`Usage: ingest-tutor-chunks [options]

Embeds all chunks produced by packages/content-pipeline and upserts them into
Supabase public.content_chunks (pgvector), while also writing offline search
docs for the Rust/WASM BM25 fallback.

Options:
  --repo <dir>          Repository root (default: cwd)
  --out <dir>           Pipeline output directory (default: <repo>/.pipeline-out)
  --provider <name>     openai | gemini | local-hash (auto-detects from API keys)
  --model <name>        Embedding model override
  --batch-size <n>      Embedding & Supabase upsert batch size (default: 100)
  --prune               Delete obsolete Supabase content_chunks IDs no longer in pipeline output
  --dry-run             Enrich & embed chunks without writing to Supabase
  --help, -h            Show this help message

Environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
  OPENAI_API_KEY        (for --provider openai)
  EMBEDDING_API_URL     (optional OpenAI-compatible embeddings URL)
  GEMINI_API_KEY        (for --provider gemini)
`);
}
async function main() {
    const args = process.argv.slice(2);
    let repoRoot = process.cwd();
    let pipelineOutDir;
    let providerArg;
    let model;
    let batchSize = 100;
    let dryRun = false;
    let prune = false;
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--repo')
            repoRoot = resolve(args[++i]);
        else if (a === '--out')
            pipelineOutDir = resolve(args[++i]);
        else if (a === '--provider')
            providerArg = args[++i];
        else if (a === '--model')
            model = args[++i];
        else if (a === '--batch-size')
            batchSize = Math.max(1, Number(args[++i]) || 100);
        else if (a === '--prune')
            prune = true;
        else if (a === '--dry-run')
            dryRun = true;
        else if (a === '--help' || a === '-h') {
            printHelp();
            return;
        }
        else {
            throw new Error(`Unknown option: ${a}`);
        }
    }
    const provider = providerArg ??
        (process.env.OPENAI_API_KEY
            ? 'openai'
            : process.env.GEMINI_API_KEY
                ? 'gemini'
                : 'local-hash');
    const apiKey = provider === 'openai'
        ? process.env.OPENAI_API_KEY
        : provider === 'gemini'
            ? process.env.GEMINI_API_KEY
            : undefined;
    const summary = await runIngestion({
        repoRoot,
        pipelineOutDir,
        provider,
        apiKey,
        apiUrl: process.env.EMBEDDING_API_URL,
        model,
        batchSize,
        supabaseUrl: process.env.SUPABASE_URL,
        supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        dryRun,
        prune,
    });
    console.log(`DiscipleOS Tutor Ingestion (${summary.provider}${summary.dryRun ? ', dry-run' : ''})`);
    console.log(`  total chunks:       ${summary.totalChunks}`);
    console.log(`    transcripts:      ${summary.transcriptChunks}`);
    console.log(`    quiz-questions:   ${summary.quizChunks}`);
    console.log(`    bible-passages:   ${summary.biblePassageChunks}`);
    console.log(`  embedded fresh:     ${summary.embeddedFresh}`);
    console.log(`  embedded cached:    ${summary.embeddedFromCache}`);
    console.log(`  unique decks:       ${summary.uniqueDeckCount}`);
    console.log(`  lessons indexed:    ${summary.lessonCount}`);
    console.log(`  upserted rows:      ${summary.upserted}`);
    if (prune)
        console.log(`  pruned stale rows:  ${summary.pruned}`);
}
main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
