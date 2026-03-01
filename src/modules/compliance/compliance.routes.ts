// src/modules/compliance/compliance.routes.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { ComplianceService } from "./compliance.service";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

// ─── Customer Routes ────────────────────────────────────────────────────────

/**
 * POST /api/compliance/kyc/documents
 */
router.post(
  "/kyc/documents",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      documentType: z.enum([
        "PASSPORT",
        "DRIVERS_LICENSE",
        "NATIONAL_ID",
        "UTILITY_BILL",
        "BANK_STATEMENT",
      ]),
      documentNumber: z.string().min(1).max(100),
      issuingCountry: z.string().length(2),
      expiryDate: z.coerce.date().optional(),
      frontImageUrl: z.string().url(),
      backImageUrl: z.string().url().optional(),
    });
    const data = schema.parse(req.body);
    const doc = await ComplianceService.submitKYCDocument(req.user!.id, data);
    res.status(201).json({ success: true, data: doc });
  }),
);

/**
 * GET /api/compliance/kyc/documents
 */
router.get(
  "/kyc/documents",
  asyncHandler(async (req: Request, res: Response) => {
    const docs = await ComplianceService.getUserKYCDocuments(req.user!.id);
    res.json({ success: true, data: docs });
  }),
);

// ─── Admin Routes ───────────────────────────────────────────────────────────

/**
 * GET /api/compliance/admin/dashboard
 */
router.get(
  "/admin/dashboard",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (_req: Request, res: Response) => {
    const stats = await ComplianceService.getDashboardStats();
    res.json({ success: true, data: stats });
  }),
);

/**
 * GET /api/compliance/admin/kyc-queue
 */
router.get(
  "/admin/kyc-queue",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const result = await ComplianceService.getKYCQueue(page, limit);
    res.json({ success: true, ...result });
  }),
);

/**
 * PATCH /api/compliance/admin/kyc/:docId/review
 */
router.patch(
  "/admin/kyc/:docId/review",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      approved: z.boolean(),
      notes: z.string().max(1000).optional(),
    });
    const data = schema.parse(req.body);
    const doc = await ComplianceService.reviewKYCDocument(
      req.params.docId as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: doc });
  }),
);

/**
 * GET /api/compliance/admin/flags
 */
router.get(
  "/admin/flags",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const type = req.query.type as string | undefined;
    const severity = req.query.severity as string | undefined;
    const status = req.query.status as string | undefined;

    const result = await ComplianceService.getComplianceFlags(page, limit, {
      type,
      severity,
      status,
    });
    res.json({ success: true, ...result });
  }),
);

/**
 * PATCH /api/compliance/admin/flags/:id/resolve
 */
router.patch(
  "/admin/flags/:id/resolve",
  AuthMiddleware.requireRole("ADMIN", "SUPER_ADMIN"),
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      status: z.enum(["RESOLVED", "ESCALATED", "FALSE_POSITIVE"]),
      notes: z.string().min(1).max(1000),
    });
    const data = schema.parse(req.body);
    const flag = await ComplianceService.resolveFlag(
      req.params.id as string,
      req.user!.id,
      data,
    );
    res.json({ success: true, data: flag });
  }),
);

export default router;
