import express from "express";
import cors from "cors";
import helmet from "helmet";
import authRoutes from "./modules/auth/auth.routes";
import evalRoutes from "./modules/eval/eval.routes";




const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

app.use("/api/eval", evalRoutes);


app.use("/api/auth", authRoutes);

app.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "Tomato Live API",
    status: "healthy"
  });
});

export default app;