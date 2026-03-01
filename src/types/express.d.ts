// src/types/express.d.ts
// Augment Express Request with authenticated user properties

import { User } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      user?: User;
      token?: string;
      requestId?: string;
    }
  }
}

export {};
