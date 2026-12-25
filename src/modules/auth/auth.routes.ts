
import { Router } from "express";
import { register, login, getMe } from "./auth.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { authorize } from "../../middleware/role.middleware";

const router = Router();

router.post("/register", register);
router.post("/login", login);

router.get("/me", authenticate, getMe);
router.get("/rider-test", authenticate, authorize("RIDER"), getMe);

export default router;
