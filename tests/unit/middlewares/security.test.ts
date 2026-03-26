// tests/unit/middlewares/security.test.ts
import { BruteForceProtection } from '@middlewares/security';

describe('BruteForceProtection', () => {
  beforeEach(() => {
    BruteForceProtection.reset('test-key');
    BruteForceProtection.reset('blocked-key');
    BruteForceProtection.reset('reset-key');
    BruteForceProtection.reset('key-a');
    BruteForceProtection.reset('key-b');
  });

  it('should allow initial attempts under the threshold', () => {
    const result = BruteForceProtection.check('test-key', 5, 15 * 60 * 1000);
    expect(result).toBe(true);
  });

  it('should track attempts and still allow before limit', () => {
    BruteForceProtection.check('test-key', 5, 15 * 60 * 1000);
    BruteForceProtection.check('test-key', 5, 15 * 60 * 1000);
    const result = BruteForceProtection.check('test-key', 5, 15 * 60 * 1000);

    expect(result).toBe(true);
  });

  it('should block after max attempts reached', () => {
    const key = 'blocked-key';

    for (let i = 0; i < 5; i++) {
      BruteForceProtection.check(key, 5, 15 * 60 * 1000);
    }

    expect(BruteForceProtection.check(key, 5, 15 * 60 * 1000)).toBe(false);
  });

  it('should reset attempts for an identifier', () => {
    const key = 'reset-key';

    for (let i = 0; i < 4; i++) {
      BruteForceProtection.check(key, 5, 15 * 60 * 1000);
    }

    BruteForceProtection.reset(key);
    expect(BruteForceProtection.check(key, 5, 15 * 60 * 1000)).toBe(true);
  });

  it('should track different keys independently', () => {
    for (let i = 0; i < 5; i++) {
      BruteForceProtection.check('key-a', 5, 15 * 60 * 1000);
    }

    expect(BruteForceProtection.check('key-a', 5, 15 * 60 * 1000)).toBe(false);
    expect(BruteForceProtection.check('key-b', 5, 15 * 60 * 1000)).toBe(true);
  });
});
