import cron, { type ScheduledTask } from "node-cron";
import { pool } from "./db";
import { broadcastPush, type PushPayload } from "./push";

interface ScheduledRow {
  id: number;
  title: string;
  body: string;
  url: string;
}

interface CronJobConfig {
  name: string;
  schedule: string;
  payload: PushPayload;
}

const CRON_JOBS: CronJobConfig[] = [
  {
    name: "december-countdown",
    schedule: "0 10 1-30 12 *",
    payload: {
      title: "Санта на связи",
      body: "До Нового года всё меньше времени — проверь список подарков",
      url: "/",
    },
  },
  {
    name: "new-year-eve",
    schedule: "55 23 31 12 *",
    payload: {
      title: "С Новым годом!",
      body: "Подарки уже под ёлкой, йо-хо-хо",
      url: "/",
    },
  },
];

async function claimNextDuePush(): Promise<ScheduledRow | null> {
  const { rows } = await pool.query<ScheduledRow>(
    `UPDATE scheduled_pushes
     SET status = 'processing'
     WHERE id = (
       SELECT id
       FROM scheduled_pushes
       WHERE status = 'pending' AND send_at <= NOW()
       ORDER BY send_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, title, body, url`
  );
  return rows[0] ?? null;
}

async function processDuePushes(): Promise<void> {
  while (true) {
    const job = await claimNextDuePush();
    if (!job) return;

    try {
      const result = await broadcastPush({
        title: job.title,
        body: job.body,
        url: job.url,
      });

      await pool.query(
        `UPDATE scheduled_pushes
         SET status = 'sent', result = $2
         WHERE id = $1`,
        [job.id, JSON.stringify(result)]
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await pool.query(
        `UPDATE scheduled_pushes
         SET status = 'failed', error = $2
         WHERE id = $1`,
        [job.id, message]
      );
      console.error(`Scheduled push #${job.id} failed:`, err);
    }
  }
}

export function startScheduler(): () => void {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processDuePushes();
    } catch (err) {
      console.error("Scheduler tick failed:", err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, 15_000);
  void tick();

  const tasks: ScheduledTask[] = [];
  const cronEnabled = process.env.CRON_ENABLED === "true";
  const cronTimezone = process.env.CRON_TIMEZONE?.trim() || "Europe/Moscow";

  if (cronEnabled) {
    for (const job of CRON_JOBS) {
      if (!cron.validate(job.schedule)) {
        console.warn(
          `Invalid cron expression for "${job.name}": "${job.schedule}"`
        );
        continue;
      }

      tasks.push(
        cron.schedule(
          job.schedule,
          () => {
            void broadcastPush(job.payload).catch((err) => {
              console.error(`Cron job "${job.name}" failed:`, err);
            });
          },
          { timezone: cronTimezone }
        )
      );

      console.log(
        `Cron job "${job.name}" scheduled: "${job.schedule}" (${cronTimezone})`
      );
    }
  }

  return () => {
    clearInterval(timer);
    for (const task of tasks) {
      task.stop();
    }
  };
}