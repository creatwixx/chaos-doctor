import type Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { anthropicTurn, openaiTurn, providersFromEnv } from '../src/providers.js';

// These tests cover the mapping from each API's response shape to a Turn. No request is sent.
const anthropicMessage = (fields: object) => fields as unknown as Anthropic.Message;
const openaiResponse = (fields: object) => fields as unknown as OpenAI.Responses.Response;

describe('anthropicTurn', () => {
  it('extracts text, tool calls and token usage, ignoring thinking blocks', () => {
    const turn = anthropicTurn(
      anthropicMessage({
        stop_reason: 'tool_use',
        usage: { input_tokens: 120, output_tokens: 30 },
        content: [
          { type: 'thinking', thinking: '', signature: 'sig' },
          { type: 'text', text: 'Checking the disk.' },
          { type: 'tool_use', id: 'toolu_1', name: 'disk_usage', input: {} },
          { type: 'tool_use', id: 'toolu_2', name: 'read_journal', input: { unit: 'bot.service' } },
        ],
      }),
    );
    expect(turn).toEqual({
      text: 'Checking the disk.',
      toolCalls: [
        { id: 'toolu_1', name: 'disk_usage', input: {} },
        { id: 'toolu_2', name: 'read_journal', input: { unit: 'bot.service' } },
      ],
      usage: { input: 120, output: 30 },
    });
  });

  it.each(['refusal', 'max_tokens'])('fails on stop reason %s so the fallback can take over', (stop_reason) => {
    expect(() => anthropicTurn(anthropicMessage({ stop_reason, content: [], usage: {} }))).toThrow(
      `model stopped early: ${stop_reason}`,
    );
  });
});

describe('openaiTurn', () => {
  it('extracts text, tool calls and token usage, ignoring reasoning items', () => {
    const turn = openaiTurn(
      openaiResponse({
        status: 'completed',
        output_text: '',
        usage: { input_tokens: 200, output_tokens: 40 },
        output: [
          { type: 'reasoning', id: 'rs_1', summary: [] },
          { type: 'function_call', call_id: 'call_1', name: 'network_check', arguments: '{"host":"1.1.1.1"}' },
        ],
      }),
    );
    expect(turn).toEqual({
      text: '',
      toolCalls: [{ id: 'call_1', name: 'network_check', input: { host: '1.1.1.1' } }],
      usage: { input: 200, output: 40 },
    });
  });

  it('fails on an incomplete response so the fallback can take over', () => {
    const response = openaiResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] });
    expect(() => openaiTurn(response)).toThrow('model stopped early: max_output_tokens');
  });
});

describe('providersFromEnv', () => {
  it('returns no provider when no key is set', () => {
    expect(providersFromEnv({})).toEqual([]);
  });

  it('puts Anthropic first and OpenAI second when both keys are set', () => {
    const names = providersFromEnv({ ANTHROPIC_API_KEY: 'test-key', OPENAI_API_KEY: 'test-key' }).map((p) => p.name);
    expect(names).toEqual(['anthropic/claude-opus-5-5', 'openai/gpt-6.3-astra']);
  });

  it('uses the model names from the environment', () => {
    const env = { OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'gpt-6-luna', ANTHROPIC_MODEL: 'ignored-without-a-key' };
    expect(providersFromEnv(env).map((p) => p.name)).toEqual(['openai/gpt-6-luna']);
  });
});
