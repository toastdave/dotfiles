#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './lib/tooling.mjs';
import { declaredBrewEntries, trustArguments } from './lib/brew.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run') || args.length > 1) throw new Error('Usage: node scripts/update-brew.mjs [--dry-run]');
  if (process.platform !== 'darwin') throw new Error('Homebrew updates are only configured on macOS');
  const entries = declaredBrewEntries(root);
  if (!args.includes('--dry-run')) for (const trust of trustArguments(entries)) run('brew', ['trust', ...trust], { stdio: 'inherit' });
  // Only update declared packages that already exist; optional apps stay optional.
  for (const kind of ['brew', 'cask']) {
    const flag = kind === 'brew' ? '--formula' : '--cask';
    const installed = new Set(run('brew', ['list', flag]).trim().split(/\s+/));
    const declared = [...new Set(entries.filter(entry => entry.kind === kind).map(entry => entry.name))];
    const packages = declared.filter(name => installed.has(name) || installed.has(name.split('/').at(-1)));
    if (packages.length) {
      if (args.includes('--dry-run')) console.log(['brew', 'upgrade', flag, ...packages].join(' '));
      else run('brew', ['upgrade', flag, ...packages], { stdio: 'inherit', timeout: 0 });
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
