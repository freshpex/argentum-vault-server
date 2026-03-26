// tests/unit/utils/encryption.test.ts
import { EncryptionService } from '@utils/encryption';

describe('EncryptionService', () => {
  describe('encrypt / decrypt', () => {
    it('should encrypt and decrypt data correctly', () => {
      const plaintext = 'Sensitive banking data 123';
      const encrypted = EncryptionService.encrypt(plaintext);

      expect(encrypted).toBeDefined();
      expect(encrypted.encrypted).toBeDefined();
      expect(encrypted.encrypted).not.toBe(plaintext);
      expect(encrypted).toHaveProperty('iv');
      expect(encrypted).toHaveProperty('authTag');

      const decrypted = EncryptionService.decrypt(encrypted);
      expect(decrypted).toBe(plaintext);
    });

    it('should produce different ciphertext for the same input', () => {
      const plaintext = 'Same input data';
      const encrypted1 = EncryptionService.encrypt(plaintext);
      const encrypted2 = EncryptionService.encrypt(plaintext);

      // Different IVs should produce different ciphertext
      expect(encrypted1).not.toBe(encrypted2);

      // Both should decrypt correctly
      expect(EncryptionService.decrypt(encrypted1)).toBe(plaintext);
      expect(EncryptionService.decrypt(encrypted2)).toBe(plaintext);
    });

    it('should handle empty strings', () => {
      const encrypted = EncryptionService.encrypt('');
      const decrypted = EncryptionService.decrypt(encrypted);
      expect(decrypted).toBe('');
    });

    it('should handle unicode characters', () => {
      const plaintext = 'こんにちは世界 💰 €1,000.00';
      const encrypted = EncryptionService.encrypt(plaintext);
      const decrypted = EncryptionService.decrypt(encrypted);
      expect(decrypted).toBe(plaintext);
    });

    it('should handle long strings', () => {
      const plaintext = 'A'.repeat(10000);
      const encrypted = EncryptionService.encrypt(plaintext);
      const decrypted = EncryptionService.decrypt(encrypted);
      expect(decrypted).toBe(plaintext);
    });
  });

  describe('hash', () => {
    it('should produce consistent SHA-256 hashes', () => {
      const input = 'hash me';
      const hash1 = EncryptionService.hash(input);
      const hash2 = EncryptionService.hash(input);
      expect(hash1).toBe(hash2);
      expect(hash1.length).toBe(64); // SHA-256 hex = 64 chars
    });

    it('should produce different hashes for different inputs', () => {
      const hash1 = EncryptionService.hash('input1');
      const hash2 = EncryptionService.hash('input2');
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('masking functions', () => {
    it('should mask a card number correctly', () => {
      const masked = EncryptionService.maskCardNumber('4521000000004521');
      expect(masked).toBe('**** **** **** 4521');
    });

    it('should mask an SSN correctly', () => {
      const masked = EncryptionService.maskSSN('123-45-6789');
      expect(masked).toBe('***-**-6789');
    });

    it('should mask an email correctly', () => {
      const masked = EncryptionService.maskEmail('john.doe@example.com');
      expect(masked).toMatch(/^j.*@.*\.com$/);
    });
  });
});
