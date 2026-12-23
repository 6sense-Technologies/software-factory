import { FactoryError } from '../domain/errors.js';
import type { LlmUsage } from '../ports/llm.js';

export interface ModelPrice {
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface BudgetLimitsInput {
  maxTokens: number;
  maxCostUsd: number;
  maxWallMs: number;
}

export function costUsd(price: ModelPrice, usage: LlmUsage): number {
  return (
    (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion) /
    1_000_000
  );
}

export class Budget {
  inputTokens = 0;
  outputTokens = 0;
  costUsdTotal = 0;

  constructor(
    readonly limits: BudgetLimitsInput,
    private readonly prices: Readonly<Record<string, ModelPrice>>,
    private readonly startedAt: number,
    private readonly now: () => number,
  ) {}

  charge(model: string, usage: LlmUsage): void {
    const price = this.prices[model];
    if (!price) throw new FactoryError(`no price configured for model ${model}`);
    this.inputTokens += usage.inputTokens;
    this.outputTokens += usage.outputTokens;
    this.costUsdTotal += costUsd(price, usage);
  }

  overBudget(): 'tokens' | 'cost' | 'time' | null {
    if (this.inputTokens + this.outputTokens > this.limits.maxTokens) return 'tokens';
    if (this.costUsdTotal > this.limits.maxCostUsd) return 'cost';
    if (this.now() - this.startedAt > this.limits.maxWallMs) return 'time';
    return null;
  }
}
