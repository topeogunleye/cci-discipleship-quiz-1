#!/usr/bin/env node
import { resolve } from 'node:path';
import { runPipeline } from './pipeline.js';
const args = process.argv.slice(2);
let repoRoot = process.cwd();
let outDir = '';
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--repo')
        repoRoot = resolve(args[++i]);
    else if (args[i] === '--out')
        outDir = resolve(args[++i]);
    else if (args[i] === '--help' || args[i] === '-h') {
        console.log('Usage: content-pipeline [--repo <root>] [--out <dir>]\n\nParses decks/, curricula/, transcripts/ and transcript/ into versioned JSON artifacts under <root>/.pipeline-out (or --out).');
        process.exit(0);
    }
}
if (!outDir)
    outDir = resolve(repoRoot, '.pipeline-out');
const summary = runPipeline({ repoRoot, outDir });
console.log(`DiscipleOS content pipeline — ${summary.generatedAt}`);
console.log('');
console.log('Per curriculum:');
for (const c of summary.curricula) {
    console.log(`  ${c.id.padEnd(26)} ${String(c.decks).padStart(3)} decks  ${String(c.questions).padStart(5)} questions  ${String(c.episodes).padStart(3)} episodes`);
}
console.log('');
console.log('Per deck:');
for (const d of summary.decks) {
    const src = d.curriculum ? `[${d.curriculum}]` : '[core]    ';
    console.log(`  ${src} ${String(d.questions).padStart(4)} q  ${d.title}  (${d.sourceFile})`);
}
console.log('');
console.log('Totals:');
console.log(`  decks:            ${summary.totals.decks}`);
console.log(`  questions:        ${summary.totals.questions}`);
console.log(`  episodes:         ${summary.totals.episodes}`);
console.log(`  transcripts:      ${summary.totals.transcripts}`);
console.log(`  chunks:           ${summary.totals.chunks} (quiz ${summary.totals.quizChunks}, transcript ${summary.totals.transcriptChunks})`);
console.log(`  legacy aliases:   ${summary.totals.legacyAliases}`);
console.log(`  duplicate q ids:  ${summary.duplicateQuestionIds.length}`);
console.log(`  duplicate chunks: ${summary.duplicateChunkIds.length}`);
console.log(`  errors:           ${summary.errors.length}`);
console.log(`  warnings:         ${summary.warnings.length}`);
if (summary.errors.length) {
    console.log('\nErrors:');
    for (const e of summary.errors)
        console.log('  ' + e);
    process.exitCode = 1;
}
if (summary.warnings.length) {
    console.log('\nWarnings (first 20):');
    for (const w of summary.warnings.slice(0, 20))
        console.log('  ' + w);
}
console.log(`\nArtifacts written to ${outDir}`);
