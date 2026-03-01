// tests/unit/utils/validation.test.ts
import {
  registrationSchema,
  loginSchema,
  createAccountSchema,
  transferSchema,
} from '@utils/validation';

describe('Validation Schemas', () => {
  describe('registrationSchema', () => {
    const validData = {
      email: 'user@example.com',
      password: 'SecureP@ss123!',
      firstName: 'John',
      lastName: 'Doe',
      phone: '+1-555-123-4567',
      dateOfBirth: '1990-01-15',
    };

    it('should accept valid registration data', () => {
      const result = registrationSchema.safeParse(validData);
      expect(result.success).toBe(true);
    });

    it('should reject invalid email', () => {
      const result = registrationSchema.safeParse({
        ...validData,
        email: 'not-an-email',
      });
      expect(result.success).toBe(false);
    });

    it('should reject weak password', () => {
      const result = registrationSchema.safeParse({
        ...validData,
        password: '123',
      });
      expect(result.success).toBe(false);
    });

    it('should reject missing firstName', () => {
      const result = registrationSchema.safeParse({
        ...validData,
        firstName: '',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('loginSchema', () => {
    it('should accept valid login', () => {
      const result = loginSchema.safeParse({
        email: 'user@example.com',
        password: 'SomeP@ss123',
      });
      expect(result.success).toBe(true);
    });

    it('should reject missing password', () => {
      const result = loginSchema.safeParse({
        email: 'user@example.com',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('createAccountSchema', () => {
    it('should accept valid account creation', () => {
      const result = createAccountSchema.safeParse({
        type: 'CHECKING',
        name: 'My Checking',
        currency: 'USD',
      });
      expect(result.success).toBe(true);
    });

    it('should reject invalid account type', () => {
      const result = createAccountSchema.safeParse({
        type: 'INVALID_TYPE',
        name: 'Bad Account',
        currency: 'USD',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('transferSchema', () => {
    it('should accept valid transfer data', () => {
      const result = transferSchema.safeParse({
        fromAccountId: '550e8400-e29b-41d4-a716-446655440000',
        toAccountId: '550e8400-e29b-41d4-a716-446655440001',
        amount: 100.50,
        description: 'Rent payment',
      });
      expect(result.success).toBe(true);
    });

    it('should reject zero amount', () => {
      const result = transferSchema.safeParse({
        fromAccountId: '550e8400-e29b-41d4-a716-446655440000',
        toAccountId: '550e8400-e29b-41d4-a716-446655440001',
        amount: 0,
        description: 'Zero transfer',
      });
      expect(result.success).toBe(false);
    });

    it('should reject negative amount', () => {
      const result = transferSchema.safeParse({
        fromAccountId: '550e8400-e29b-41d4-a716-446655440000',
        toAccountId: '550e8400-e29b-41d4-a716-446655440001',
        amount: -50,
        description: 'Negative transfer',
      });
      expect(result.success).toBe(false);
    });
  });
});
