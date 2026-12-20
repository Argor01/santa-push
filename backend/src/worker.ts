import { initDb, pool } from "./db";
import { startScheduler } from "./scheduler";

async function start() {
  await initDb();
  const stopScheduler = startScheduler();
  console.log("Push worker started");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Worker received ${signal}, shutting down...`);
    stopScheduler();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

start().catch((err) => {
  console.error("Failed to start worker:", err);
  process.exit(1);
});