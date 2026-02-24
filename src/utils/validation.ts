// src/utils/validation.ts
import { z } from "zod";

export const emailSchema = z.string().email().max(255);
export const phoneSchema = z
  .string()
  .regex(/^\+?[\d\s\-()]{10,}$/, "Invalid phone number");
export const currencySchema = z.enum([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CAD",
  "AUD",
  "CHF",
  "CNY",
]);
export const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .regex(/[A-Z]/, "Must contain uppercase letter")
  .regex(/[a-z]/, "Must contain lowercase letter")
  .regex(/\d/, "Must contain number")
  .regex(
    /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/,
    "Must contain special character",
  );

export const accountNumberSchema = z.string().min(8).max(50);
export const ibanSchema = z
  .string()
  .regex(/^[A-Z]{2}[\dA-Z]{1,30}$/, "Invalid IBAN");
export const routingNumberSchema = z
  .string()
  .regex(/^\d{9}$/, "Invalid routing number");

export const amountSchema = z.coerce
  .number()
  .positive("Amount must be positive")
  .max(999999999999);

export const registrationSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  firstName: z.string().min(2).max(100),
  lastName: z.string().min(2).max(100),
  dateOfBirth: z.coerce.date(),
  phone: phoneSchema,
  agreeToTerms: z.boolean().refine((v) => v === true, "Must agree to terms"),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
  mfaToken: z.string().optional(),
});

export const createAccountSchema = z.object({
  type: z.enum(["CHECKING", "SAVINGS", "BUSINESS"]),
  currency: currencySchema.optional().default("USD"),
});

export const transferSchema = z.object({
  fromAccountId: z.string().cuid(),
  toAccountId: z.string().cuid().optional(),
  toBeneficiaryId: z.string().cuid().optional(),
  amount: amountSchema,
  description: z.string().max(500),
  reference: z.string().max(255).optional(),
});

export const createBeneficiarySchema = z.object({
  name: z.string().min(2).max(255),
  type: z.enum(["INTERNAL", "EXTERNAL", "WIRE"]),
  accountNumber: z.string().optional(),
  routingNumber: z.string().optional(),
  bankName: z.string().optional(),
  iban: ibanSchema.optional(),
  swift: z.string().length(11).optional(),
});

export type RegistrationInput = z.infer<typeof registrationSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type TransferInput = z.infer<typeof transferSchema>;
export type CreateBeneficiaryInput = z.infer<typeof createBeneficiarySchema>;
