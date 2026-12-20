import webpush, { WebPushError } from "web-push";
import { pool } from "./db";

const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;
const subject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

if (!publicKey || !privateKey) {
  throw new Error("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are required");
}

webpush.setVapidDetails(subject, publicKey, privateKey);

export interface SubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface BroadcastResult {
  total: number;
  sent: number;
  removed: number;
  failed: number;
}

interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function sendPush(
  sub: SubscriptionRecord,
  payload: PushPayload
): Promise<{ gone: boolean }> {
  try {
    await webpush.sendNotification(sub, JSON.stringify(payload), {
      TTL: 3600,
      urgency: "high",
      timeout: 10_000,
    });
    return { gone: false };
  } catch (err) {
    if (
      err instanceof WebPushError &&
      (err.statusCode === 404 || err.statusCode === 410)
    ) {
      return { gone: true };
    }
    throw err;
  }
}

export async function broadcastPush(
  payload: PushPayload,
  batchSize = 20
): Promise<BroadcastResult> {
  const { rows } = await pool.query<SubscriptionRow>(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions"
  );

  let sent = 0;
  let failed = 0;
  const staleEndpoints: string[] = [];

  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);

    await Promise.all(
      batch.map(async (row) => {
        const sub: SubscriptionRecord = {
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        };

        try {
          const { gone } = await sendPush(sub, payload);
          if (gone) {
            staleEndpoints.push(row.endpoint);
          } else {
            sent += 1;
          }
        } catch (err) {
          failed += 1;
          console.error("Broadcast push failed:", err);
        }
      })
    );
  }

  if (staleEndpoints.length > 0) {
    await pool.query(
      "DELETE FROM push_subscriptions WHERE endpoint = ANY($1::text[])",
      [staleEndpoints]
    );
  }

  return {
    total: rows.length,
    sent,
    removed: staleEndpoints.length,
    failed,
  };
}