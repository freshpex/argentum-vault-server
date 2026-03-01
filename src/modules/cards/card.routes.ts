import { Router, Request, Response } from "express";
import { z } from "zod";
import { AuthMiddleware } from "@middlewares/auth";
import { asyncHandler } from "@middlewares/errorHandler";
import { CardService } from "./card.service";
import { CardStatus, CardType } from "@prisma/client";

const router = Router();

router.use(AuthMiddleware.verify);
router.use(AuthMiddleware.verifyAndLoadUser);

router.get(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const cards = await CardService.getMyCards(req.user!.id);
    res.json({ success: true, data: cards });
  }),
);

router.post(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const payload = z
      .object({
        accountId: z.string().min(1),
        type: z.nativeEnum(CardType),
        isVirtual: z.boolean().optional(),
      })
      .parse(req.body);

    const card = await CardService.requestCard(req.user!.id, payload);
    res.status(201).json({ success: true, data: card });
  }),
);

router.patch(
  "/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const payload = z
      .object({
        status: z.nativeEnum(CardStatus).optional(),
        dailyLimit: z.number().min(0).optional(),
        monthlyLimit: z.number().min(0).optional(),
      })
      .parse(req.body);

    const card = await CardService.updateCardSettings(
      req.user!.id,
      req.params.id as string,
      payload,
    );
    res.json({ success: true, data: card });
  }),
);

export default router;
