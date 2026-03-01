import { Router, Request, Response } from "express";
import { z } from "zod";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { StatementService } from "./statement.service";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

router.get(
  "/export.csv",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ accountId: z.string().min(1) });
    const { accountId } = schema.parse(req.query);
    const csv = await StatementService.getCsv(req.user!.id, accountId);

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=statement-${accountId}.csv`,
    );
    return res.status(200).send(csv);
  }),
);

router.post(
  "/email",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ accountId: z.string().min(1) });
    const { accountId } = schema.parse(req.body);
    await StatementService.emailStatement(req.user!.id, accountId);
    return res.json({ success: true });
  }),
);

router.get(
  "/print.html",
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({ accountId: z.string().min(1) });
    const { accountId } = schema.parse(req.query);
    const html = await StatementService.getPrintableHtml(
      req.user!.id,
      accountId,
    );

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(html);
  }),
);

export default router;
