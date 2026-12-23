import type { LlmChatRequest, LlmChatResponse, LlmClient } from '@factory/core';

export type ScriptedLlmResponse =
  LlmChatResponse | ((request: LlmChatRequest) => LlmChatResponse | Promise<LlmChatResponse>);

export class FakeLlmClient implements LlmClient {
  readonly calls: LlmChatRequest[] = [];

  constructor(private readonly script: ScriptedLlmResponse[]) {}

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    this.calls.push(request);
    const next = this.script.shift();
    if (!next) throw new Error('FakeLlmClient has no scripted response');
    return typeof next === 'function' ? next(request) : next;
  }
}
