const { runExport, expireExports } = require("./auditExports");
const { evaluateAlerts, flushIngestionFailures, noteIngestionFailure } = require("./auditMonitoring");

function startAuditWorker() {
  if (process.env.AUDIT_WORKER_ENABLED === "false") return;
  let running = false;
  let lastMonitoring = 0;
  async function tick() {
    if (running) return;
    running = true;
    try {
      if (Date.now() - lastMonitoring > 60000) {
        await flushIngestionFailures();
        await evaluateAlerts();
        await expireExports();
        lastMonitoring = Date.now();
      }
      await runExport();
    } catch (error) {
      noteIngestionFailure();
      console.error(JSON.stringify({ event: "audit.worker_failed", code: error.original?.code || "AUDIT_WORKER_FAILED" }));
    } finally {
      running = false;
    }
  }
  setInterval(tick, 5000).unref();
}

module.exports = { startAuditWorker };
