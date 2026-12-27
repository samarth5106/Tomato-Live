
import { Router } from "express";
import {
  createOrder,
  updateOrderStatus,
  getOrder
} from "./order.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { authorize } from "../../middleware/role.middleware";
import { trackOrder } from "../tracking/tracking.controller";

const router = Router();
router.get("/:id/track", authenticate, trackOrder);

router.get(
  "/:id",
  authenticate,
  getOrder
);

router.post("/", authenticate, authorize("CUSTOMER"), createOrder);

router.post("/:id/status", authenticate, updateOrderStatus);

export default router;
