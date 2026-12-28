import compression from "compression";
import cors from "cors";
import express, { Request, Response } from "express";
import http from "http";
import mongoose, { ConnectOptions } from "mongoose";
import morgan from "morgan";
import { Server } from "socket.io";
import AdminRoutes from "./AdminRoutes";
import { DB, PORT } from "./Config";
import {
  InitializeSetting,
  InitializeShopSettings,
} from "./Controllers/SettingsController";
import { errorHandler } from "./Middleware/errorHandler";
import Routes from "./UserRoutes";
import { requestMetricsMiddleware } from "./Utils/RequestMetrics";
import { startRealtimeTrafficBroadcast } from "./Utils/RealtimeTrafficBroadcaster";
import { startEventLoopMonitor } from "./Utils/ProcessHealth";
import { startBirthdayGreetingScheduler } from "./Utils/BirthdayGreeting";
import { startMessengerWorker } from "./messenger/queue";
import { startOrderUpdates } from "./messenger/orderUpdates";
import { startMessengerReviews } from "./messenger/reviews";
import { startAutomations } from "./automation/engine";
import { startCallWorker } from "./calls/queue";
// import "./workers/orderWorker";

// Workers can share any TCP connection
// In this case it is an HTTP server

const app = express();

/* Gzip every JSON response.
 *
 * Nothing compressed these before: the proxy in front only gzips text/html, so
 * `/blogs/get-all` went out as 49 KB and the handful of lookups the storefront
 * needs to render its homepage came to roughly 140 KB of plain JSON. These
 * bodies are highly repetitive, so gzip takes them down by about 85%.
 *
 * The 1 KB threshold is compression's default: below it the gzip header and the
 * CPU cost outweigh what is saved. Requests asking for no compression are
 * honoured through the standard `x-no-compression` opt-out.
 */
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) =>
      req.headers["x-no-compression"] ? false : compression.filter(req, res),
  })
);

// AI prompts (product details, Bangla copy) can pass the default 100 KB.
app.use("/v1/admin/ai", express.json({ limit: "1mb" }));
// Meta signs the exact bytes of its webhook, so that body stays unparsed.
app.use("/v1/messenger/webhook", express.raw({ type: "application/json", limit: "1mb" }));
// So does the call engine.
app.use("/v1/calls/webhook", express.raw({ type: "application/json", limit: "1mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Browser origins allowed to call the API. Hardcoded defaults cover local dev
// and the production sites; CLIENT_BASE_URL / STOREFRONT_URL are added from the
// env, and CORS_ORIGINS (comma-separated) can add more without a redeploy of code.
const allowedOrigins = Array.from(
  new Set(
    [
      "http://localhost:5000",
      "http://localhost:5173",
      "http://localhost:5174",
      "http://localhost:3000",
      "http://localhost:3001",
      "https://bongoboti.com",
      "https://www.bongoboti.com",
      "https://admin.bongoboti.com",
      "https://blogs.bongoboti.com",
      process.env.CLIENT_BASE_URL,
      process.env.STOREFRONT_URL,
      ...(process.env.CORS_ORIGINS ?? "").split(","),
    ]
      .map((o) => (o ?? "").trim().replace(/\/+$/, ""))
      .filter(Boolean)
  )
);

const corsOptions = {
  origin: (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true); // Allow the request
    } else {
      callback(new Error("Not allowed by CORS")); // Reject the request
    }
  },
  methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
  credentials: true, // Allow cookies & auth headers
};

app.use(cors(corsOptions)); // Apply CORS middleware

app.use(errorHandler);
// The courier and POS webhooks may carry their secret in the address.
morgan.token("url", (req: any) =>
  String(req.originalUrl || req.url).replace(/([?&]token=)[^&]*/gi, "$1***")
);
// Meta's webhook check carries the verify token in its address.
app.use(morgan("tiny", { skip: (req: any) => req.originalUrl.startsWith("/v1/messenger/webhook") }));
// Samples latency/error rate for the admin System Health page.
app.use(requestMetricsMiddleware);

app.get("/", (req: Request, res: Response) => {
  res.send("Hello ! Welcome to Bongoboti backend");
});

app.use("/v1", Routes);
app.use("/v1/admin", AdminRoutes);

const server = http.createServer(app);

export const customSocketIo = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  },
});

mongoose.set("strictQuery", false);
mongoose
  .connect(DB, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  } as ConnectOptions)
  .then(() =>
    server.listen(PORT, () => {
      console.log(`Database Connection Successfully`);
      InitializeSetting();
      InitializeShopSettings();
      startEventLoopMonitor();
      startRealtimeTrafficBroadcast();
      startBirthdayGreetingScheduler();
      startMessengerWorker();
      startMessengerReviews();
      startOrderUpdates();
      startCallWorker();
      startAutomations();
    })
  )
  .catch(() => console.log("Database Connection Failed"));
