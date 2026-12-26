
import { Router } from "express";
import { updateRiderLocation } from "./rider.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { authorize } from "../../middleware/role.middleware";

const router = Router();

router.post(
  "/:id/location",
  authenticate,
  authorize("RIDER"),
  updateRiderLocation
);

export default router;
