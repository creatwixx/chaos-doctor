import { describe, expect, it } from 'vitest';
import { diagnose, MAX_STEPS, runAgent, type Options } from '../src/agent.js';
import type { Backend } from '../src/backends.js';
import type { Provider, ToolCall, ToolResult, Turn } from '../src/providers.js';

type Sent = string | ToolResult[];

/** A provider that replays a fixed script, so the loop is tested without an API key. */
function scripted(script: (sent: Sent, turnNumber: number) => Partial<Turn>, name = 'fake') {
  const sent: Sent[] = [];
  const provider: Provider = {
    name,
    startChat: () => ({
      send: async (input) => {
        sent.push(input);
        return { text: '', toolCalls: [], usage: { input: 10, output: 5 }, ...script(input, sent.length) };
      },
    }),
  };
  return { provider, sent };
}

function setup(approveAnswer = true) {
  const executed: string[] = [];
  const approvals: string[][][] = [];
  const logs: string[] = [];
  const backend: Backend = {
    exec: async (file, args) => {
      executed.push([file, ...args].join(' '));
      return { stdout: 'recorded output', stderr: '', code: 0 };
    },
  };
  const options: Options = {
    backend,
    symptom: 'the assistant stopped replying',
    approve: async (commands) => {
      approvals.push(commands);
      return approveAnswer;
    },
    log: (line) => logs.push(line),
  };
  return { options, executed, approvals, logs };
}

const call = (name: string, input: Record<string, unknown> = {}, id = 'call-1'): ToolCall => ({ id, name, input });

describe('runAgent', () => {
  it('feeds tool results back until the model answers in text', async () => {
    const { options, executed } = setup();
    const { provider, sent } = scripted((_sent, turn) =>
      turn === 1
        ? { toolCalls: [call('disk_usage', {}, 'a'), call('memory_usage', {}, 'b')] }
        : { text: 'Likely cause: disk full' },
    );

    const diagnosis = await runAgent(provider, options);

    expect(diagnosis).toEqual({
      report: 'Likely cause: disk full',
      provider: 'fake',
      steps: 2,
      usage: { input: 20, output: 10 },
    });
    expect(executed).toEqual(['df -h', 'free -m']);
    expect(sent[0]).toBe('the assistant stopped replying');
    expect(sent[1]).toEqual([
      { id: 'a', output: '$ df -h\nrecorded output' },
      { id: 'b', output: '$ free -m\nrecorded output' },
    ]);
  });

  it('returns invalid input to the model as an error and runs nothing', async () => {
    const { options, executed } = setup();
    const { provider, sent } = scripted((_sent, turn) =>
      turn === 1 ? { toolCalls: [call('read_journal', { unit: 'x; rm -rf /' })] } : { text: 'done' },
    );

    await runAgent(provider, options);

    expect(executed).toEqual([]);
    expect(sent[1]).toEqual([{ id: 'call-1', output: expect.stringContaining('invalid "unit"'), isError: true }]);
  });

  it('returns an unknown tool name to the model as an error', async () => {
    const { options, executed } = setup();
    const { provider, sent } = scripted((_sent, turn) =>
      turn === 1 ? { toolCalls: [call('delete_everything')] } : { text: 'done' },
    );

    await runAgent(provider, options);

    expect(executed).toEqual([]);
    expect(sent[1]).toEqual([{ id: 'call-1', output: 'unknown tool: delete_everything', isError: true }]);
  });

  it('does not restart a service when the user declines', async () => {
    const { options, executed, approvals } = setup(false);
    const { provider, sent } = scripted((_sent, turn) =>
      turn === 1 ? { toolCalls: [call('restart_service', { unit: 'bot.service' })] } : { text: 'done' },
    );

    await runAgent(provider, options);

    expect(approvals).toEqual([[['systemctl', 'restart', 'bot.service']]]);
    expect(executed).toEqual([]);
    expect(sent[1]).toEqual([{ id: 'call-1', output: 'the user declined this action', isError: true }]);
  });

  it('restarts a service only after the user approves the exact command', async () => {
    const { options, executed, approvals } = setup(true);
    const { provider } = scripted((_sent, turn) =>
      turn === 1 ? { toolCalls: [call('restart_service', { unit: 'bot.service' })] } : { text: 'done' },
    );

    await runAgent(provider, options);

    expect(approvals).toHaveLength(1);
    expect(executed).toEqual(['systemctl restart bot.service']);
  });

  it('never asks for approval when the restart input is invalid', async () => {
    const { options, approvals } = setup(true);
    const { provider } = scripted((_sent, turn) =>
      turn === 1 ? { toolCalls: [call('restart_service', { unit: '--force' })] } : { text: 'done' },
    );

    await runAgent(provider, options);

    expect(approvals).toEqual([]);
  });

  it('refuses tools on the last step and accepts the report that follows', async () => {
    const { options, executed } = setup();
    const { provider, sent } = scripted((_sent, turn) =>
      turn <= MAX_STEPS ? { toolCalls: [call('disk_usage')] } : { text: 'final report' },
    );

    const diagnosis = await runAgent(provider, options);

    expect(diagnosis.report).toBe('final report');
    expect(executed).toHaveLength(MAX_STEPS - 1);
    expect(sent.at(-1)).toEqual([{ id: 'call-1', output: expect.stringContaining('Step limit reached'), isError: true }]);
  });

  it('treats an answer with no text and no tool calls as a failure', async () => {
    const { options } = setup();
    const { provider } = scripted(() => ({ text: '  ' }));

    await expect(runAgent(provider, options)).rejects.toThrow('the model returned an empty answer');
  });

  it('gives up when the model keeps calling tools past the limit', async () => {
    const { options } = setup();
    const { provider } = scripted(() => ({ toolCalls: [call('disk_usage')] }));

    await expect(runAgent(provider, options)).rejects.toThrow(`no diagnosis after ${MAX_STEPS} steps`);
  });
});

describe('diagnose', () => {
  const failing = (name: string) =>
    scripted(() => {
      throw new Error('503 overloaded');
    }, name);

  it('falls back to the next provider when the first one fails', async () => {
    const { options, logs } = setup();
    const backup = scripted(() => ({ text: 'report from backup' }), 'backup');

    const diagnosis = await diagnose([failing('primary').provider, backup.provider], options);

    expect(diagnosis.provider).toBe('backup');
    expect(backup.sent).toEqual(['the assistant stopped replying']);
    expect(logs).toContain('primary failed: 503 overloaded');
  });

  it('does not fall back after an approved restart', async () => {
    const { options, executed } = setup(true);
    const primary = scripted((_sent, turn) => {
      if (turn === 1) return { toolCalls: [call('restart_service', { unit: 'bot.service' })] };
      throw new Error('connection lost');
    }, 'primary');
    const backup = scripted(() => ({ text: 'report from backup' }), 'backup');

    await expect(diagnose([primary.provider, backup.provider], options)).rejects.toThrow('connection lost');
    expect(executed).toEqual(['systemctl restart bot.service']);
    expect(backup.sent).toEqual([]);
  });

  it('throws the last error when every provider fails', async () => {
    const { options } = setup();
    await expect(diagnose([failing('a').provider, failing('b').provider], options)).rejects.toThrow('503 overloaded');
  });

  it('explains what to set when no provider is configured', async () => {
    const { options } = setup();
    await expect(diagnose([], options)).rejects.toThrow('set ANTHROPIC_API_KEY or OPENAI_API_KEY');
  });
});
