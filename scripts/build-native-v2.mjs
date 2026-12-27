#!/usr/bin/env node
/**
 * Build DiscipleOS v2 (`apps/web`) into `dist-native/` for Capacitor Android/iOS QA packaging.
 *
 * Usage:
 *   npm run build:native:v2
 *   VITE_API_BASE=https://staging-v2-preprod-gate.cci-discipleship-quiz.pages.dev npm run sync:android:v2
 *
 * Keeps the default `npm run sync` / `scripts/build.js` legacy v1 mobile pipeline unchanged until
 * v2 physical Android/iOS playback verification (docs/private-video-operations.md) is signed off.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const webDir = path.join(repoRoot, 'apps', 'web');
const webDistDir = path.join(webDir, 'dist');
const nativeOutDir = path.join(repoRoot, 'dist-native');

const execOpts = {
  cwd: repoRoot,
  env: {
    ...process.env,
    VITE_BASE_PATH: './',
    VITE_API_BASE:
      process.env.VITE_API_BASE || 'https://cci-discipleship-quiz.pages.dev',
  },
  stdio: 'inherit',
};

function runNpm(args) {
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm', ...args], execOpts);
  } else {
    execFileSync('npm', args, execOpts);
  }
}

console.log(
  `Building DiscipleOS v2 native bundle -> dist-native/ (VITE_API_BASE=${execOpts.env.VITE_API_BASE})`,
);

runNpm(['run', 'pipeline']);
runNpm(['--prefix', 'apps/web', 'run', 'build']);

fs.rmSync(nativeOutDir, { recursive: true, force: true });
fs.cpSync(webDistDir, nativeOutDir, { recursive: true });
console.log(`Synced apps/web/dist -> ${nativeOutDir}`);
