import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const brewfiles = ['Brewfile.core', 'Brewfile'];

export function parseBrewfile(text) {
  return [...text.matchAll(/^(brew|cask) "([^"]+)"/gm)].map(([, kind, name]) => ({ kind, name }));
}

export function declaredBrewEntries(root) {
  return brewfiles.flatMap(file => parseBrewfile(readFileSync(join(root, 'macos', file), 'utf8')));
}

// Homebrew loads third-party tap formulae and casks only after they are trusted.
// Declaring one in a Brewfile is the owner's decision to trust that exact entry, not its whole tap.
export function trustArguments(entries) {
  const thirdParty = kind => [...new Set(entries
    .filter(entry => entry.kind === kind && entry.name.split('/').length === 3 && !entry.name.startsWith('homebrew/'))
    .map(entry => entry.name))];
  return [['--formula', thirdParty('brew')], ['--cask', thirdParty('cask')]]
    .filter(([, names]) => names.length)
    .map(([flag, names]) => [flag, ...names]);
}
