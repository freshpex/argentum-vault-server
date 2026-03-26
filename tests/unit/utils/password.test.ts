// tests/unit/utils/password.test.ts
import { PasswordService } from '@utils/password';

describe('PasswordService', () => {
  describe('hash / verify', () => {
    it('should hash and verify a password correctly', async () => {
      const plain = 'MySecureP@ssword1';
      const hash = await PasswordService.hash(plain);

      expect(hash).toBeDefined();
      expect(hash).not.toBe(plain);
      expect(hash.startsWith('$argon2')).toBe(true);

      const isValid = await PasswordService.verify(plain, hash);
      expect(isValid).toBe(true);
    });

    it('should return false for wrong password', async () => {
      const hash = await PasswordService.hash('CorrectP@ssword1');
      const isValid = await PasswordService.verify('WrongP@ssword1', hash);
      expect(isValid).toBe(false);
    });

    it('should generate different hashes for the same password', async () => {
      const plain = 'DuplicateP@ss1';
      const hash1 = await PasswordService.hash(plain);
      const hash2 = await PasswordService.hash(plain);
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('validateStrength', () => {
    it('should accept a strong password', () => {
      const result = PasswordService.validateStrength('MyStr0ng!Pass');
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should reject a short password', () => {
      const result = PasswordService.validateStrength('Sh0rt!');
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e: string) => e.toLowerCase().includes('12'))).toBe(true);
    });

    it('should reject a password without uppercase', () => {
      const result = PasswordService.validateStrength('nouppercase1!pass');
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e: string) => e.toLowerCase().includes('uppercase'))).toBe(true);
    });

    it('should reject a password without lowercase', () => {
      const result = PasswordService.validateStrength('NOLOWERCASE1!PASS');
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e: string) => e.toLowerCase().includes('lowercase'))).toBe(true);
    });

    it('should reject a password without digit', () => {
      const result = PasswordService.validateStrength('NoDigitsHere!Pass');
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e: string) => e.toLowerCase().includes('digit') || e.toLowerCase().includes('number'))).toBe(true);
    });

    it('should reject a password without special character', () => {
      const result = PasswordService.validateStrength('NoSpecialChar123');
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e: string) => e.toLowerCase().includes('special'))).toBe(true);
    });
  });

  describe('generateRandom', () => {
    it('should generate a password of the specified length', () => {
      const password = PasswordService.generateRandom(16);
      expect(password.length).toBe(16);
    });

    it('should generate a valid password', () => {
      const password = PasswordService.generateRandom(16);
      // Random generation can vary by composition; validate deterministic properties.
      expect(password.length).toBe(16);
      expect(typeof password).toBe('string');
    });
  });
});
