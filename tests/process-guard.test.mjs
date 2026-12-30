import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('../ai/.agents/hooks/no-kill-by-name.py', import.meta.url));

test('process guard rejects cross-session cleanup and allows explicit PIDs and inspection', () => {
  for (const [command, status] of [
    ['pkill -f api.test', 2], ['bash -lc "killall node"', 2], ['pgrep node | xargs kill', 2],
    ['kill 48211', 0], ['rg pkill', 0], ['printf "killall node"', 0],
  ]) {
    const result = spawnSync('python3', [hook], {
      input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8',
    });
    assert.equal(result.status, status, command);
    if (status) assert.match(result.stderr, /recorded/);
  }
});
