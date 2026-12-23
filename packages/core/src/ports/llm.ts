export interface LlmToolSchema {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export type LlmStopReason = 'end' | 'tool_use' | 'max_tokens' | 'error';

export interface LlmChatRequest {
  system: string;
  messages: LlmMessage[];
  tools: LlmToolSchema[];
  model: string;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface LlmChatResponse {
  text: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  stopReason: LlmStopReason;
}

export interface LlmClient {
  chat(request: LlmChatRequest): Promise<LlmChatResponse>;
}
