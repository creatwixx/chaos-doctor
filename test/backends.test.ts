import { describe, expect, it } from 'vitest';
import { liveBackend, loadFixture, replayBackend } from '../src/backends.js';

// Node itself is the test command, so these run on any OS.
const node = process.execPath;

describe('liveBackend', () => {
  it('returns stdout with exit code 0', async () => {
    const result = await liveBackend().exec(node, ['-e', 'console.log("ok")']);
    expect(result).toEqual({ stdout: 'ok\n', stderr: '', code: 0 });
  });

  it('treats a non-zero exit as data', async () => {
    const result = await liveBackend().exec(node, ['-e', 'console.error("dead"); process.exit(3)']);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('dead');
  });

  it('kills a command that exceeds the timeout', async () => {
    const result = await liveBackend(200).exec(node, ['-e', 'setTimeout(() => {}, 10000)']);
    expect(result.code).toBe(-1);
    expect(result.stderr).toContain('timed out after 200 ms');
  });

  it('reports a missing program instead of throwing', async () => {
    const result = await liveBackend().exec('definitely-not-a-real-command', []);
    expect(result.code).toBe(-1);
    expect(result.stderr).toContain('ENOENT');
  });

  it('passes arguments without a shell', async () => {
    const hostile = '$(echo hacked); ls';
    const result = await liveBackend().exec(node, ['-e', 'console.log(process.argv[1])', hostile]);
    expect(result.stdout).toBe(`${hostile}\n`);
  });
});

describe('replayBackend', () => {
  const backend = replayBackend({
    description: 'test',
    symptom: 'test',
    expect: '',
    commands: { 'df -h': { stdout: 'Filesystem', stderr: '', code: 0 } },
  });

  it('returns the recorded result for a known command', async () => {
    expect(await backend.exec('df', ['-h'])).toEqual({ stdout: 'Filesystem', stderr: '', code: 0 });
  });

  it('says so when a command was not recorded', async () => {
    const result = await backend.exec('free', ['-m']);
    expect(result.code).toBe(127);
    expect(result.stderr).toContain('no recording for "free -m"');
  });
});

describe('loadFixture', () => {
  it('rejects names that could escape the fixtures folder', () => {
    expect(() => loadFixture('../package')).toThrow('invalid scenario name');
  });

  it('names the problem when the scenario does not exist', () => {
    expect(() => loadFixture('no-such-scenario')).toThrow('unknown scenario: no-such-scenario');
  });
});
