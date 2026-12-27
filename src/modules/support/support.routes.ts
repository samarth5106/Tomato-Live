
import { Router } from "express";
import { askSupport } from "./support.controller";
import { authenticate } from "../../middleware/auth.middleware";

const router = Router();

router.post("/ask", authenticate, askSupport);

export default router;
