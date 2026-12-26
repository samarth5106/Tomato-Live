import { Router } from "express";
import {
  getRiderOffers,
  updateRiderLocation,
  acceptRiderOffer
} from "./rider.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { authorize } from "../../middleware/role.middleware";

const router = Router();

router.post(
  "/:id/location",
  authenticate,
  authorize("RIDER"),
  updateRiderLocation
);

router.get(
  "/:id/offers",
  authenticate,
  authorize("RIDER"),
  getRiderOffers
);

router.post(
  "/:id/offers/:offerId/accept",
  authenticate,
  authorize("RIDER"),
  acceptRiderOffer
);

export default router;