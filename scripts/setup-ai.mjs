#!/usr/bin/env node
// Restore only declared skills and instructions; never copy authentication or app state.
import { readFileSync, existsSync, lstatSync, realpathSync, mkdirSync, renameSync,
  symlinkSync, readlinkSync, readdirSync, cpSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { skillLockPath } from './lib/skills.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const manifest = JSON.parse(readFileSync(join(root, 'ai/skills.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const merge = args.has('--merge') || (existsSync(join(home, '.bashrc')) &&
  readFileSync(join(home, '.bashrc'), 'utf8').includes('# >>> dotfiles omarchy >>>'));
const withPi = args.has('--with-pi');
const valid = ['--with-pi', '--link-existing', '--vendors-only', '--resume', '--merge'];
const sources = [...args].filter(x => x.startsWith('--source=')).map(x => x.slice('--source='.length));
if (sources.some(source => !manifest.vendors.some(vendor => vendor.source === source))) {
  console.error('Every --source must name a vendor in ai/skills.json');
  process.exit(2);
}
if (sources.length && !args.has('--vendors-only')) {
  console.error('--source requires --vendors-only; selected vendor restoration does not change instructions');
  process.exit(2);
}
const vendors = sources.length ? manifest.vendors.filter(vendor => sources.includes(vendor.source)) : manifest.vendors;
if ([...args].some(x => !valid.includes(x) && !x.startsWith('--source='))) {
  console.error(`Usage: node scripts/setup-ai.mjs [${valid.join(' | ')}] [--source=owner/repo]`);
  process.exit(2);
}
const run = (command, argv, options = {}) => execFileSync(command, argv, { stdio: 'inherit', ...options });
let readSettings = path => JSON.parse(readFileSync(path, 'utf8'));
const backupRoot = join(home, '.local/state/dotfiles/backups', `${Date.now()}-${process.pid}`);
const lockPath = skillLockPath(home);
function present(path) { try { lstatSync(path); return true; } catch { return false; } }
function backup(path) {
  let destination = join(backupRoot, relative(home, path));
  while (present(destination)) destination += ".previous";
  mkdirSync(dirname(destination), { recursive: true });
  // A parent may have been a folded Stow link: resolve the source before moving.
  renameSync(path, destination);
  console.log(`Backed up ${path} -> ${destination}`);
}
function link(source, destination) {
  if (!existsSync(source)) throw new Error(`Missing source: ${source}`);
  if (present(destination)) {
    try { if (realpathSync(destination) === realpathSync(source)) return; } catch {}
    backup(destination);
  }
  mkdirSync(dirname(destination), { recursive: true });
  symlinkSync(relative(realpathSync(dirname(destination)), realpathSync(source)), destination);
}

try {
  if (!args.has('--vendors-only')) {
    const { ConfigPlan, readJson } = await import('./lib/config.mjs');
    const plan = new ConfigPlan(home);
    if (merge) {
      const { configurePi, configureInstructions } = await import('./setup-omarchy.mjs');
      readSettings = path => readJson(path).value;
      if (withPi) configurePi(plan);
      configureInstructions(plan, withPi);
    }
    const hooks = readSettings(join(root, 'ai/.agents/hooks.json'));
    plan.json(join(home, '.claude/settings.json'), { autoMemoryEnabled: false, ...hooks });
    plan.json(join(home, '.codex/hooks.json'), hooks);
    link(join(root, 'ai/.agents/hooks.json'), join(home, '.agents/hooks.json'));
    link(join(root, 'ai/.agents/hooks/no-kill-by-name.py'), join(home, '.agents/hooks/no-kill-by-name.py'));
    plan.apply();
  }
  const canonical = join(home, '.agents/skills');
  const targets = ['.claude/skills', '.codex/skills', ...(withPi ? ['.pi/agent/skills'] : [])];
  const linkSkill = name => {
    for (const target of targets) link(join(canonical, name), join(home, target, name));
  };
  let personal;
  if (!args.has('--vendors-only')) {
    personal = process.env.PERSONAL_SKILLS_DIR || join(home, 'code/projects/skills');
    if (!existsSync(personal)) {
      mkdirSync(dirname(personal), { recursive: true });
      run('git', ['clone', manifest.personalRepository, personal]);
    }
    // Existing checkout is authoritative; never reset, pull over edits, or change branches.
    if (!existsSync(join(personal, 'install'))) throw new Error(`Not a personal-skills checkout: ${personal}`);
    // Custom skills must not wait for every upstream download to succeed.
    const names = readdirSync(join(personal, 'skills')).filter(name => existsSync(join(personal, 'skills', name, 'SKILL.md')));
    for (const name of names) {
      const source = join(personal, 'skills', name);
      for (const target of ['.agents/skills', ...targets]) link(source, join(home, target, name));
    }
    if (!merge) {
      link(join(root, 'ai/.agents/AGENTS.md'), join(home, '.agents/AGENTS.md'));
      link(join(home, '.agents/AGENTS.md'), join(home, '.codex/AGENTS.md'));
      if (withPi) link(join(home, '.agents/AGENTS.md'), join(home, '.pi/agent/AGENTS.md'));
      link(join(root, 'ai/.claude/CLAUDE.md'), join(home, '.claude/CLAUDE.md'));
    }
    console.log(`Linked ${names.length} personal skills from ${personal}`);
  }
  if (!args.has('--link-existing')) {
    for (const vendor of vendors) {
      if (args.has('--resume')) {
        const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')).skills : {};
        if (vendor.skills.every(name => lock[name]?.source === vendor.source && lock[name]?.ref === vendor.ref && existsSync(join(canonical, name, 'SKILL.md')))) {
          console.log(`Already restored ${vendor.source}@${vendor.ref}`);
          for (const name of vendor.skills) linkSkill(name);
          continue;
        }
      }
      console.log(`\nRestore ${vendor.source}@${vendor.ref}`);
      if (merge) for (const name of vendor.skills) {
        const source = join(canonical, name);
        if (existsSync(source)) {
          const destination = join(backupRoot, '.agents/skills', name);
          mkdirSync(dirname(destination), { recursive: true });
          cpSync(source, destination, { recursive: true, dereference: true });
        }
      }
      run('npx', ['--yes', `skills@${manifest.skillsCliVersion}`, 'add',
        `https://github.com/${vendor.source}/tree/${vendor.ref}`, '--global',
        '--skill', ...vendor.skills, '--agent', 'codex', 'claude-code', '--yes']);
      if (!existsSync(lockPath)) throw new Error(`Skills CLI did not write its installation inventory at ${lockPath}; check the installer output above`);
      const restored = JSON.parse(readFileSync(lockPath, 'utf8')).skills;
      for (const name of vendor.skills) {
        if (!existsSync(join(canonical, name, 'SKILL.md')) || restored[name]?.source !== vendor.source || restored[name]?.ref !== vendor.ref) {
          throw new Error(`Installer did not restore ${name} at ${vendor.source}@${vendor.ref}`);
        }
      }
      // Finish each source before the next download; later failures leave it usable.
      for (const name of vendor.skills) linkSkill(name);
    }
  } else {
    // Adopt older manual installs without fetching or changing skill contents.
    for (const vendor of vendors) for (const name of vendor.skills) {
      const destination = join(canonical, name);
      if (!existsSync(join(destination, 'SKILL.md'))) {
        const source = targets.map(t => join(home, t, name)).find(p => existsSync(join(p, 'SKILL.md')));
        if (!source) throw new Error(`Missing ${name}; rerun without --link-existing to restore it`);
        if (present(destination)) backup(destination);
        mkdirSync(canonical, { recursive: true });
        cpSync(source, destination, { recursive: true, dereference: true });
      }
      linkSkill(name);
    }
  }
  if (withPi && !args.has('--vendors-only')) {
    const pi = join(home, '.pi/agent');
    mkdirSync(pi, { recursive: true });
    for (const filename of ['settings.json', 'mcp.json']) {
      const destination = join(pi, filename);
      if (!present(destination)) cpSync(join(root, 'ai/pi', filename), destination);
    }
    // Existing preferences and credentials remain local; restore declared extensions.
    if (!args.has('--link-existing')) {
      const settings = JSON.parse(readFileSync(join(root, 'ai/pi/settings.json'), 'utf8'));
      for (const source of settings.packages) {
        const match = source.match(/^npm:(.+)@([^@]+)$/);
        if (!match) throw new Error(`Expected a pinned npm Pi extension: ${source}`);
        const [, name, version] = match;
        const pkg = join(pi, 'npm/node_modules', name, 'package.json');
        const local = readSettings(join(pi, 'settings.json'));
        if (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).version === version && local.packages?.some(p => (typeof p === 'string' ? p : p.source) === source)) continue;
        run('pi', ['install', source]);
      }
    }
  }
  // Remove only dead links into the shared skills directory. Preserve other client content.
  for (const target of targets) {
    const directory = join(home, target);
    if (!existsSync(directory)) continue;
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (!lstatSync(path).isSymbolicLink() || existsSync(path)) continue;
      const oldSource = resolve(dirname(path), readlinkSync(path));
      if (oldSource.startsWith(`${canonical}/`) || (personal && oldSource.startsWith(`${resolve(personal, 'skills')}/`))) {
        // Backup is reversible, including retired names from previous vendor installs.
        backup(path);
      }
    }
  }
  console.log('\nAI skills restored. Authenticate clients and configure MCP servers in T3.');
} catch (error) {
  console.error(`\nAI setup failed: ${error.message}`);
  process.exit(1);
}
