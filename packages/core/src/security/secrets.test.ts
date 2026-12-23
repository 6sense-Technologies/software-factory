import { describe, expect, it } from 'vitest';
import { findSecrets, redactSecrets } from './secrets.js';

describe('secret scan', () => {
  it('finds common tokens and redacts them', () => {
    const text = 'token ghp_abcdefghijklmnopqrstuvwxyz123456 and AKIAIOSFODNN7EXAMPLE';
    expect(findSecrets(text).length).toBeGreaterThanOrEqual(2);
    expect(redactSecrets(text)).not.toContain('ghp_');
    expect(redactSecrets(text)).not.toContain('AKIA');
    expect(redactSecrets('custom-value', ['custom-value'])).toBe('[REDACTED]');
  });
});
