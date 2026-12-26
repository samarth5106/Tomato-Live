
import { Router } from "express";
import { handlePaymentWebhook } from "./payment.controller";

const router = Router();

router.post("/webhook", handlePaymentWebhook);

export default router;
