#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './lib/tooling.mjs';
import { declaredBrewEntries, trustArguments } from './lib/brew.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run') || args.length > 1) throw new Error('Usage: node scripts/trust-brew.mjs [--dry-run]');
  if (process.platform !== 'darwin') throw new Error('Homebrew trust is only configured on macOS');
  for (const trust of trustArguments(declaredBrewEntries(root))) {
    if (args.includes('--dry-run')) console.log(['brew', 'trust', ...trust].join(' '));
    else run('brew', ['trust', ...trust], { stdio: 'inherit' });
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
