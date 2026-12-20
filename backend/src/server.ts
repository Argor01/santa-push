import crypto from "node:crypto";
import cors from "cors";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { initDb, pool } from "./db";
import {
  broadcastPush,
  sendPush,
  type PushPayload,
  type SubscriptionRecord,
} from "./push";

const port = Number(process.env.PORT) || 4000;
const adminToken = process.env.ADMIN_TOKEN || "";
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const corsOrigins = process.env.CORS_ORIGIN?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

type AsyncHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<unknown>;

function wrap(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isSubscription(value: unknown): value is SubscriptionRecord {
  if (!value || typeof value !== "object") return false;
  const sub = value as Record<string, unknown>;
  const keys = sub.keys as Record<string, unknown> | undefined;
  return (
    typeof sub.endpoint === "string" &&
    isHttpsUrl(sub.endpoint) &&
    typeof keys?.p256dh === "string" &&
    keys.p256dh.length > 0 &&
    typeof keys?.auth === "string" &&
    keys.auth.length > 0
  );
}

function isPayload(value: unknown): value is PushPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  if (typeof payload.title !== "string" || typeof payload.body !== "string") {
    return false;
  }

  const title = payload.title.trim();
  const body = payload.body.trim();
  if (!title || title.length > 100 || !body || body.length > 300) {
    return false;
  }

  if (payload.url !== undefined) {
    if (
      typeof payload.url !== "string" ||
      !payload.url.startsWith("/") ||
      payload.url.startsWith("//")
    ) {
      return false;
    }
  }

  return true;
}

function isValidAdminToken(provided: string | undefined): boolean {
  if (!adminToken || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const app = express();
app.set("trust proxy", 1);

const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

const pushLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(helmet());
app.use(cors({ origin: corsOrigins?.length ? corsOrigins : true }));
app.use(express.json({ limit: "32kb" }));
app.use("/api/", apiLimiter);

app.get(
  "/api/health",
  wrap(async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      return res.json({ ok: true });
    } catch {
      return res.status(503).json({ ok: false });
    }
  })
);

app.get("/api/vapid-public-key", (_req, res) => {
  res.json({ publicKey: vapidPublicKey });
});

app.post(
  "/api/subscriptions",
  wrap(async (req, res) => {
    const subscription = req.body?.subscription;
    if (!isSubscription(subscription)) {
      return res.status(400).json({ error: "Invalid push subscription" });
    }

    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint)
       DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
    );

    return res.status(201).json({ ok: true });
  })
);

app.delete(
  "/api/subscriptions",
  wrap(async (req, res) => {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== "string" || !isHttpsUrl(endpoint)) {
      return res.status(400).json({ error: "Invalid endpoint" });
    }

    await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [
      endpoint,
    ]);
    return res.json({ ok: true });
  })
);

app.post(
  "/api/push/test",
  pushLimiter,
  wrap(async (req, res) => {
    const subscription = req.body?.subscription;
    const payload = req.body?.payload;

    if (!isSubscription(subscription)) {
      return res.status(400).json({ error: "Invalid push subscription" });
    }
    if (!isPayload(payload)) {
      return res.status(400).json({ error: "Invalid push payload" });
    }

    const { gone } = await sendPush(subscription, {
      title: payload.title.trim(),
      body: payload.body.trim(),
      url: payload.url || "/",
      tag: payload.tag,
    });

    if (gone) {
      await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [
        subscription.endpoint,
      ]);
      return res.status(410).json({ error: "Subscription expired" });
    }

    return res.json({ ok: true });
  })
);

app.post(
  "/api/push/broadcast",
  pushLimiter,
  wrap(async (req, res) => {
    if (!isValidAdminToken(req.header("x-admin-token"))) {
      return res.status(401).json({ error: "Неверный токен рассылки" });
    }

    const payload = req.body?.payload;
    if (!isPayload(payload)) {
      return res.status(400).json({ error: "Invalid push payload" });
    }

    const result = await broadcastPush({
      title: payload.title.trim(),
      body: payload.body.trim(),
      url: payload.url || "/",
      tag: payload.tag,
    });

    return res.json(result);
  })
);

app.post(
  "/api/push/schedule",
  pushLimiter,
  wrap(async (req, res) => {
    if (!isValidAdminToken(req.header("x-admin-token"))) {
      return res.status(401).json({ error: "Неверный токен рассылки" });
    }

    const payload = req.body?.payload;
    const sendAt = req.body?.sendAt;

    if (!isPayload(payload)) {
      return res.status(400).json({ error: "Invalid push payload" });
    }

    if (typeof sendAt !== "string") {
      return res
        .status(400)
        .json({ error: "sendAt must be an ISO date string" });
    }

    const scheduledDate = new Date(sendAt);
    if (
      Number.isNaN(scheduledDate.getTime()) ||
      scheduledDate.getTime() <= Date.now()
    ) {
      return res
        .status(400)
        .json({ error: "sendAt must be a valid future date" });
    }

    const { rows } = await pool.query<{
      id: number;
      send_at: string;
      status: string;
    }>(
      `INSERT INTO scheduled_pushes (title, body, url, send_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, send_at, status`,
      [
        payload.title.trim(),
        payload.body.trim(),
        payload.url || "/",
        scheduledDate.toISOString(),
      ]
    );

    return res.status(201).json({
      id: rows[0].id,
      sendAt: rows[0].send_at,
      status: rows[0].status,
    });
  })
);

app.get(
  "/api/push/scheduled",
  wrap(async (req, res) => {
    if (!isValidAdminToken(req.header("x-admin-token"))) {
      return res.status(401).json({ error: "Неверный токен рассылки" });
    }

    const { rows } = await pool.query(
      `SELECT id, title, body, url, send_at, status, result, error, created_at
       FROM scheduled_pushes
       ORDER BY send_at DESC
       LIMIT 50`
    );

    return res.json({ items: rows });
  })
);

app.delete(
  "/api/push/scheduled/:id",
  wrap(async (req, res) => {
    if (!isValidAdminToken(req.header("x-admin-token"))) {
      return res.status(401).json({ error: "Неверный токен рассылки" });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid schedule id" });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM scheduled_pushes
       WHERE id = $1 AND status = 'pending'`,
      [id]
    );

    if (!rowCount) {
      return res
        .status(404)
        .json({ error: "Pending scheduled push not found" });
    }

    return res.json({ ok: true, id });
  })
);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

async function start() {
  await initDb();

  const server = app.listen(port, () => {
    console.log(`Backend listening on port ${port}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});