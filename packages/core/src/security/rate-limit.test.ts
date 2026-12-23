import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rate-limit.js';

describe('rate limiter', () => {
  it('blocks a key after the window limit', () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1_000, () => now);
    expect(limiter.allow('human')).toBe(true);
    expect(limiter.allow('human')).toBe(true);
    expect(limiter.allow('human')).toBe(false);
    now = 1_001;
    expect(limiter.allow('human')).toBe(true);
  });
});
