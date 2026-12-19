import { readdirSync, readFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadFixture, replayBackend } from '../src/backends.js';
import { runCommands, tools } from '../src/tools.js';

const UNIT = 'assistant-bot.service';

/** Runs one tool against one recorded scenario. */
function replay(scenario: string, toolName: string, input: Record<string, unknown> = {}) {
  const tool = tools.find((candidate) => candidate.name === toolName);
  if (!tool) throw new Error(`no tool named ${toolName}`);
  return runCommands(tool.commands(input), replayBackend(loadFixture(scenario)));
}

const scenarios = readdirSync(new URL('../fixtures', import.meta.url)).map((file) => file.replace('.json', ''));

it('ships the three scenarios', () => {
  expect(scenarios).toEqual(['crash-loop', 'disk-full', 'dns-down']);
});

describe.each(scenarios)('fixture %s', (scenario) => {
  it('has the metadata the evals need', () => {
    const fixture = loadFixture(scenario);
    expect(fixture.description).not.toBe('');
    expect(fixture.symptom).not.toBe('');
    expect(fixture.expect).not.toBe('');
  });

  it('has a recording for every tool', async () => {
    for (const tool of tools) {
      const input = tool.name === 'network_check' ? { host: 'api.telegram.org' } : { unit: UNIT };
      expect(await replay(scenario, tool.name, input)).not.toContain('no recording');
    }
    expect(await replay(scenario, 'service_status')).toContain(UNIT);
  });

  it('contains nothing from the machine it was recorded on', () => {
    const text = readFileSync(new URL(`../fixtures/${scenario}.json`, import.meta.url), 'utf8');
    expect(text).not.toMatch(/\/Users\/|\/home\//);
    // Also catches the name and host of whoever runs the tests, which is the author before each push.
    for (const personal of [userInfo().username, hostname()]) {
      if (personal.length >= 4) expect(text).not.toContain(personal);
    }
  });
});

describe('each scenario shows its root cause through the tools', () => {
  it('crash-loop: the service restarts in a loop and logs an invalid config', async () => {
    expect(await replay('crash-loop', 'service_status', { unit: UNIT })).toContain('activating (auto-restart)');
    expect(await replay('crash-loop', 'read_journal', { unit: UNIT })).toContain('Invalid config /etc/assistant-bot/config.json');
  });

  it('disk-full: the data volume is at 100% and writes fail', async () => {
    expect(await replay('disk-full', 'disk_usage')).toMatch(/100% \/var\/lib\/assistant-bot/);
    expect(await replay('disk-full', 'read_journal', { unit: UNIT })).toContain('ENOSPC');
  });

  it('dns-down: names do not resolve but the network is reachable', async () => {
    expect(await replay('dns-down', 'network_check', { host: 'api.telegram.org' })).toContain(
      'Temporary failure in name resolution',
    );
    expect(await replay('dns-down', 'network_check', { host: '1.1.1.1' })).toContain('1 received');
  });
});
