import express from "express";
import cors from "cors";
import helmet from "helmet";
import authRoutes from "./modules/auth/auth.routes";



const app = express();

app.use(helmet());
app.use(cors());

app.use(express.json());
app.use("/api/auth", authRoutes);

app.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "Tomato Live API",
    status: "healthy"
  });
});

export default app;