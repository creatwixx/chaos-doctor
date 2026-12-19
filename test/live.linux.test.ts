import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { liveBackend } from '../src/backends.js';
import { runCommands } from '../src/tools.js';

// Real commands on a real Linux machine with systemd. Skipped elsewhere; runs in CI on the Ubuntu runner.
describe.skipIf(process.platform !== 'linux' || !existsSync('/run/systemd/system'))('live backend on Linux', () => {
  const backend = liveBackend();

  it('reads disk and memory usage', async () => {
    expect(await runCommands([['df', '-h']], backend)).toContain('Filesystem');
    expect(await runCommands([['free', '-m']], backend)).toContain('Mem:');
  });

  it('lists systemd services', async () => {
    const output = await runCommands([['systemctl', 'list-units', '--type=service', '--no-pager', '--plain']], backend);
    expect(output).toContain('.service');
  });
});
