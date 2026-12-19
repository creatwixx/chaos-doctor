import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems';
import type { Tool } from './tools.js';

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  /** The id of the ToolCall this answers. */
  id: string;
  output: string;
  isError?: boolean;
}

export interface Usage {
  input: number;
  output: number;
}

/** One model response: final text, or tool calls the agent must answer. */
export interface Turn {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
}

/** One conversation. It keeps its own history in the provider's native format. */
export interface Chat {
  send(input: string | ToolResult[]): Promise<Turn>;
}

export interface Provider {
  name: string;
  startChat(system: string, tools: Tool[]): Chat;
}

// Both SDKs retry transient errors twice on their own; this caps each attempt.
const TIMEOUT_MS = 120_000;

export function anthropicProvider(apiKey: string, model = 'claude-opus-5-5'): Provider {
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS });
  return {
    name: `anthropic/${model}`,
    startChat(system, tools) {
      const messages: Anthropic.MessageParam[] = [];
      return {
        async send(input) {
          messages.push({
            role: 'user',
            content:
              typeof input === 'string'
                ? input
                : input.map((result) => ({
                    type: 'tool_result' as const,
                    tool_use_id: result.id,
                    content: result.output,
                    is_error: result.isError,
                  })),
          });
          const response = await client.messages.create({
            model,
            max_tokens: 16_000,
            system,
            messages,
            tools: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema: tool.parameters as Anthropic.Tool.InputSchema,
            })),
          });
          // The whole content goes back unchanged: it holds the thinking blocks the model needs next turn.
          messages.push({ role: 'assistant', content: response.content });
          return anthropicTurn(response);
        },
      };
    },
  };
}

export function anthropicTurn(response: Anthropic.Message): Turn {
  if (response.stop_reason !== 'end_turn' && response.stop_reason !== 'tool_use') {
    throw new Error(`model stopped early: ${response.stop_reason}`); // refusal, max_tokens, ...
  }
  return {
    text: response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join(''),
    toolCalls: response.content
      .filter((block) => block.type === 'tool_use')
      .map((block) => ({ id: block.id, name: block.name, input: block.input as Record<string, unknown> })),
    usage: { input: response.usage.input_tokens, output: response.usage.output_tokens },
  };
}

export function openaiProvider(apiKey: string, model = 'gpt-6.3-astra'): Provider {
  const client = new OpenAI({ apiKey, timeout: TIMEOUT_MS });
  return {
    name: `openai/${model}`,
    startChat(system, tools) {
      const input: OpenAI.Responses.ResponseInput = [];
      return {
        async send(message) {
          if (typeof message === 'string') {
            input.push({ role: 'user', content: message });
          } else {
            for (const result of message) {
              // This API has no error flag on tool results, so the error is marked in the text.
              const output = result.isError ? `ERROR: ${result.output}` : result.output;
              input.push({ type: 'function_call_output', call_id: result.id, output });
            }
          }
          const response = await client.responses.create({
            model,
            instructions: system,
            input,
            tools: tools.map((tool) => ({
              type: 'function' as const,
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
              strict: false, // optional parameters are not allowed in strict mode; tools.ts validates anyway
            })),
          });
          // Output items go back unchanged: they hold the reasoning items the model needs next turn.
          input.push(...toResponseInputItems(response.output));
          return openaiTurn(response);
        },
      };
    },
  };
}

export function openaiTurn(response: OpenAI.Responses.Response): Turn {
  if (response.status !== 'completed') {
    throw new Error(`model stopped early: ${response.incomplete_details?.reason ?? response.status}`);
  }
  return {
    text: response.output_text,
    toolCalls: response.output
      .filter((item) => item.type === 'function_call')
      .map((item) => ({ id: item.call_id, name: item.name, input: JSON.parse(item.arguments) as Record<string, unknown> })),
    usage: { input: response.usage?.input_tokens ?? 0, output: response.usage?.output_tokens ?? 0 },
  };
}

/** Providers in fallback order: whichever API keys are set, Anthropic first. */
export function providersFromEnv(env: NodeJS.ProcessEnv): Provider[] {
  const providers: Provider[] = [];
  if (env.ANTHROPIC_API_KEY) providers.push(anthropicProvider(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL || undefined));
  if (env.OPENAI_API_KEY) providers.push(openaiProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL || undefined));
  return providers;
}
