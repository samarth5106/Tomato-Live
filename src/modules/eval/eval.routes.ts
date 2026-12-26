
import { Router } from "express";
import { createActors } from "./eval.controller";

const router = Router();

router.post("/actors", createActors);

export default router;
