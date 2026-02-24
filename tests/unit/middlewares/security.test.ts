// tests/unit/middlewares/security.test.ts
import { BruteForceProtection } from '@middlewares/security';

describe('BruteForceProtection', () => {
  let protection: BruteForceProtection;

  beforeEach(() => {
    protection = new BruteForceProtection(5, 15 * 60 * 1000); // 5 attempts, 15 min window
  });

  it('should not block on first attempt', () => {
    const result = protection.isBlocked('test-key');
    expect(result).toBe(false);
  });

  it('should track failed attempts', () => {
    protection.recordFailedAttempt('test-key');
    protection.recordFailedAttempt('test-key');
    protection.recordFailedAttempt('test-key');

    // Still under the limit
    expect(protection.isBlocked('test-key')).toBe(false);
  });

  it('should block after max attempts exceeded', () => {
    const key = 'blocked-key';

    for (let i = 0; i < 5; i++) {
      protection.recordFailedAttempt(key);
    }

    expect(protection.isBlocked(key)).toBe(true);
  });

  it('should reset after successful attempt', () => {
    const key = 'reset-key';

    for (let i = 0; i < 4; i++) {
      protection.recordFailedAttempt(key);
    }

    protection.reset(key);
    expect(protection.isBlocked(key)).toBe(false);
  });

  it('should track different keys independently', () => {
    for (let i = 0; i < 5; i++) {
      protection.recordFailedAttempt('key-a');
    }

    expect(protection.isBlocked('key-a')).toBe(true);
    expect(protection.isBlocked('key-b')).toBe(false);
  });
});
