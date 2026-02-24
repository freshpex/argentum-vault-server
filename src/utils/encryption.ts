// src/utils/encryption.ts
import crypto, { CipherGCM, DecipherGCM } from "crypto";

const ALGORITHM = "aes-256-gcm";
const ENCRYPTION_KEY = Buffer.from(
  process.env.ENCRYPTION_KEY || "0".repeat(64),
  "hex",
);

interface EncryptedData {
  encrypted: string;
  iv: string;
  authTag: string;
}

export class EncryptionService {
  /**
   * Encrypts sensitive data (card numbers, SSN, etc.)
   */
  static encrypt(plaintext: string): EncryptedData {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      ALGORITHM,
      ENCRYPTION_KEY,
      iv,
    ) as CipherGCM;

    let encrypted = cipher.update(plaintext, "utf8", "hex");
    encrypted += cipher.final("hex");

    const authTag = cipher.getAuthTag();

    return {
      encrypted,
      iv: iv.toString("hex"),
      authTag: authTag.toString("hex"),
    };
  }

  /**
   * Decrypts encrypted data
   */
  static decrypt(data: EncryptedData): string {
    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      ENCRYPTION_KEY,
      Buffer.from(data.iv, "hex"),
    ) as DecipherGCM;

    decipher.setAuthTag(Buffer.from(data.authTag, "hex"));

    let decrypted = decipher.update(data.encrypted, "hex", "utf8");
    decrypted += decipher.final("utf8");

    return decrypted;
  }

  /**
   * Hash for one-way encryption (passwords, etc.)
   */
  static hash(data: string): string {
    return crypto.createHash("sha256").update(data).digest("hex");
  }

  /**
   * Mask sensitive data for display
   */
  static maskCardNumber(cardNumber: string): string {
    const last4 = cardNumber.slice(-4);
    return `**** **** **** ${last4}`;
  }

  static maskSSN(ssn: string): string {
    return `***-**-${ssn.slice(-4)}`;
  }

  static maskEmail(email: string): string {
    const [name, domain] = email.split("@");
    const maskedName = name.charAt(0) + "***" + name.slice(-1);
    return `${maskedName}@${domain}`;
  }
}
