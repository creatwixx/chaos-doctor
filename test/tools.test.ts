import { describe, expect, it } from 'vitest';
import type { Backend } from '../src/backends.js';
import { runCommands, tools } from '../src/tools.js';

function tool(name: string) {
  const found = tools.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no tool named ${name}`);
  return found;
}

describe('tool input validation', () => {
  const badUnits = [
    'nginx', // no .service suffix
    '-rf.service', // would be read as a flag
    'two words.service',
    '../../etc/passwd.service',
    'x;reboot.service',
    '$(id).service',
    `${'a'.repeat(200)}.service`,
    42,
    null,
  ];

  for (const name of ['service_status', 'read_journal', 'restart_service']) {
    it.each(badUnits)(`${name} rejects unit %j`, (unit) => {
      expect(() => tool(name).commands({ unit })).toThrow('invalid "unit"');
    });
  }

  it.each(['-c5', 'two words', 'x;reboot', '$(id)', '', 'a'.repeat(300), 7])('network_check rejects host %j', (host) => {
    expect(() => tool('network_check').commands({ host })).toThrow('invalid "host"');
  });

  it('requires a unit where the tool cannot work without one', () => {
    expect(() => tool('read_journal').commands({})).toThrow('invalid "unit"');
    expect(() => tool('restart_service').commands({})).toThrow('invalid "unit"');
  });
});

describe('tool commands', () => {
  it('lists loaded and enabled services when service_status gets no unit', () => {
    expect(tool('service_status').commands({})).toEqual([
      ['systemctl', 'list-units', '--type=service', '--no-pager', '--plain'],
      ['systemctl', 'list-unit-files', '--type=service', '--state=enabled', '--no-pager'],
    ]);
  });

  it('builds argument arrays from valid input', () => {
    expect(tool('restart_service').commands({ unit: 'assistant-bot.service' })).toEqual([
      ['systemctl', 'restart', 'assistant-bot.service'],
    ]);
    expect(tool('read_journal').commands({ unit: 'getty@tty1.service' })[0]).toContain('--unit=getty@tty1.service');
    expect(tool('network_check').commands({ host: '1.1.1.1' })).toHaveLength(3);
  });

  it('marks only restart_service as needing approval', () => {
    expect(tools.filter((candidate) => candidate.needsApproval).map((candidate) => candidate.name)).toEqual([
      'restart_service',
    ]);
  });
});

describe('runCommands', () => {
  const backendReturning = (stdout: string, code = 0): Backend => ({
    exec: async () => ({ stdout, stderr: '', code }),
  });

  it('labels each command and reports a non-zero exit code', async () => {
    const output = await runCommands([['systemctl', 'status', 'x.service']], backendReturning('inactive (dead)', 3));
    expect(output).toBe('$ systemctl status x.service\ninactive (dead)\n[exit code 3]');
  });

  it('truncates long output but keeps the start and the end', async () => {
    const output = await runCommands([['df', '-h']], backendReturning(`START${'x'.repeat(20_000)}END`));
    expect(output.length).toBeLessThan(8200);
    expect(output).toContain('START');
    expect(output).toContain('characters truncated');
    expect(output.endsWith('END')).toBe(true);
  });
});
