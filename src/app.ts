import express from "express";
import cors from "cors";
import helmet from "helmet";
import authRoutes from "./modules/auth/auth.routes";
import evalRoutes from "./modules/eval/eval.routes";
import riderRoutes from "./modules/riders/rider.routes";
import orderRoutes from "./modules/orders/order.routes";
import paymentRoutes from "./modules/payments/payment.routes";
import supportRoutes from "./modules/support/support.routes";

const app = express();

app.use(helmet());
app.use(cors());
app.use(
  express.json({
    verify: (req, res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    }
  })
);
app.use("/api/support", supportRoutes);

app.use("/api/eval", evalRoutes);


app.use("/api/auth", authRoutes);

app.use("/api/riders", riderRoutes);

app.use("/api/orders", orderRoutes);

app.use("/api/payments", paymentRoutes);

app.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "Tomato Live API",
    status: "healthy"
  });
});

export default app;