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
