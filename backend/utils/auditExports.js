const { createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pipeline, finished } = require("node:stream/promises");
const { randomUUID } = require("node:crypto");
const { User, sequelize } = require("../models");
const { getRoles, permissionKeys } = require("./accessGrants");
const { accessSnapshot, filterEvents, listEvents, has, invalid, select } = require("./auditQueries");
const { withAuditTransaction } = require("./auditTransaction");
const { writeAuditEvent } = require("./auditService");
const { writeXlsx } = require("./auditWorkbook");

const formats = new Set(["csv", "xlsx", "json"]);
const fields = [
  "event_uid", "occurred_at", "actor_name", "actor_roles", "event_name", "description",
  "module", "resource", "record_id", "record_label", "status", "severity",
  "organization_id", "department_id", "source", "request_id", "correlation_id",
];
const filterKeys = [
  "from", "to", "search", "actor", "role", "organization", "department", "module",
  "action", "resource", "record", "status", "severity", "ip", "source", "event",
  "request", "category", "view",
];
const storage = () => path.resolve(process.env.AUDIT_EXPORT_DIR || "private/audit-exports");
const filename = (key, format) => path.join(storage(), `${key}.${format}`);
const event = (name, id, extra = {}) => ({
  name: `audit.export.${name}`, action: "export", module: "audit", resource: "audit_export",
  recordId: id, description: `Audit export ${name}`, ...extra,
});

async function createExport(req) {
  const { format, filters } = req.body || {};
  if (!formats.has(format) || !filters || typeof filters !== "object" || Array.isArray(filters)) {
    throw invalid("Invalid export request");
  }
  const input = Object.fromEntries(filterKeys.filter((key) => filters[key] != null).map((key) => [key, filters[key]]));
  filterEvents(input, req.user);
  return withAuditTransaction(req, async (transaction) => {
    // Serialize concurrent submissions from the same requester.
    await select("SELECT pg_advisory_xact_lock(hashtext($userId))", { userId: req.user.user_id }, transaction);
    const [pending] = await select(`
      SELECT count(*)::int AS count FROM audit_exports
      WHERE requester_id = $userId AND status IN ('QUEUED','RUNNING')
    `, { userId: req.user.user_id }, transaction);
    if (pending.count >= 3) throw Object.assign(new Error("Too many pending exports"), { status: 429 });

    const [job] = await select(`
      INSERT INTO audit_exports (requester_id, requester_name, format, filters, access_snapshot, high_water_id)
      SELECT $userId, $name, $format, $filters::jsonb, $access::jsonb, COALESCE(max(id), 0)
      FROM audit_logs RETURNING id, status, format
    `, {
      userId: req.user.user_id, name: req.user.full_name, format,
      filters: JSON.stringify(input), access: JSON.stringify(await accessSnapshot(req.user)),
    }, transaction);
    await writeAuditEvent(req, event("requested", job.id, { metadata: { format } }), transaction);
    return job;
  });
}

function listExports(user) {
  return select(`
    SELECT id, format, status, row_count, enqueued_at, finished_at, expires_at, error_code
    FROM audit_exports WHERE requester_id = $userId ORDER BY enqueued_at DESC LIMIT 100
  `, { userId: user.user_id });
}

async function sameAccess(user, saved) {
  const current = await accessSnapshot(user);
  return Object.entries(current).every(([key, value]) => key === "scope"
    ? value.length === saved.scope?.length && value.every((scope, index) =>
      scope.organization_id === saved.scope[index].organization_id && scope.department_id === saved.scope[index].department_id)
    : value === saved[key]);
}

async function downloadExport(req, res) {
  const { id } = req.params;
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw invalid("Invalid export ID");
  const [job] = await select(`
    SELECT storage_key, format, access_snapshot FROM audit_exports
    WHERE id::text = $id AND requester_id = $userId AND status = 'READY' AND expires_at > now()
  `, { id, userId: req.user.user_id });
  if (!job || !await sameAccess(req.user, job.access_snapshot)) {
    return res.status(404).json({ message: "Export unavailable" });
  }
  await fs.access(filename(job.storage_key, job.format));
  await writeAuditEvent(req, event("downloaded", id));
  res.download(filename(job.storage_key, job.format), `audit-events-${id}.${job.format}`);
}

function csv(values) {
  return values.map((value) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",") + "\r\n";
}

function cell(row, key) {
  const value = row[key];
  if (value instanceof Date) return value.toISOString();
  return Array.isArray(value) ? value.join(", ") : value;
}

async function runExport() {
  const lease = randomUUID();
  const [job] = await select(`
    UPDATE audit_exports SET status = 'RUNNING', started_at = now(), lease_id = $lease, attempts = attempts + 1
    WHERE id = (
      SELECT id FROM audit_exports WHERE attempts < 3 AND
        (status = 'QUEUED' OR (status = 'RUNNING' AND started_at < now() - interval '5 minutes'))
      ORDER BY enqueued_at FOR UPDATE SKIP LOCKED LIMIT 1
    ) RETURNING *
  `, { lease });
  if (!job) return;

  const output = filename(lease, job.format);
  const system = { method: "JOB", auditRoute: "/audit/exports", audit: { source: "worker" } };
  let errorCode = "EXPORT_FAILED";
  try {
    const user = await User.findByPk(job.requester_id, { attributes: ["user_id", "full_name", "is_active"] });
    const actor = user?.get({ plain: true });
    if (actor) {
      const roles = await getRoles(actor.user_id);
      actor.roles = roles;
      actor.permissions = permissionKeys(roles);
    }
    if (!actor?.is_active || !has(actor, "view") || !has(actor, "export") || !await sameAccess(actor, job.access_snapshot)) {
      errorCode = "ACCESS_CHANGED";
      throw new Error(errorCode);
    }

    await fs.mkdir(storage(), { recursive: true, mode: 0o700 });
    const stream = createWriteStream(output, { flags: "wx", mode: 0o600 });
    const completion = finished(stream);
    completion.catch(() => {});
    const exportedAt = new Date().toISOString();
    let count = 0;
    async function* data() {
      let cursor;
      do {
        const page = await listEvents({ ...job.filters, cursor, limit: 100 }, actor, job.high_water_id);
        for (const row of page.results) {
          count++;
          if (job.format === "xlsx" && count > 1048573) {
            errorCode = "XLSX_ROW_LIMIT";
            throw new Error(errorCode);
          }
          const values = Object.fromEntries(fields.map((key) => [key, cell(row, key)]));
          yield values;
        }
        cursor = page.nextCursor;
        if (cursor) {
          const active = await select(`
            UPDATE audit_exports SET started_at = now()
            WHERE id = $id AND lease_id = $lease AND status = 'RUNNING' RETURNING id
          `, { id: job.id, lease });
          if (!active.length) throw new Error("Export lease expired");
        }
      } while (cursor);
    }
    try {
      if (job.format === "xlsx") {
        async function* rows() {
          yield ["Exported at", exportedAt];
          yield ["Requested by", job.requester_name];
          yield fields;
          for await (const value of data()) yield Object.values(value);
        }
        await writeXlsx(stream, rows());
        stream.end();
      } else {
        async function* serialized() {
          if (job.format === "csv") {
            yield csv(["Exported at", exportedAt]);
            yield csv(["Requested by", job.requester_name]);
            yield csv(fields);
            for await (const value of data()) yield csv(Object.values(value));
            return;
          }
          yield JSON.stringify({ exportedAt, requester: job.requester_name }).slice(0, -1) + ',"events":[';
          let separator = "";
          for await (const value of data()) {
            yield separator + JSON.stringify(value);
            separator = ",";
          }
          yield "]}";
        }
        await pipeline(serialized(), stream);
      }
      await completion;
    } catch (error) {
      stream.destroy();
      await completion.catch(() => {});
      throw error;
    }

    await withAuditTransaction(system, async (transaction) => {
      const ready = await select(`
        UPDATE audit_exports SET status = 'READY', storage_key = $lease, row_count = $count,
          finished_at = now(), expires_at = now() + interval '24 hours'
        WHERE id = $id AND lease_id = $lease AND status = 'RUNNING' RETURNING id
      `, { id: job.id, lease, count }, transaction);
      if (!ready.length) throw new Error("Export lease expired");
      await writeAuditEvent(system, event("completed", job.id, {
        actor, metadata: { row_count: count, format: job.format }, severity: "INFO",
      }), transaction);
    }, actor);
  } catch {
    await fs.rm(output, { force: true });
    const retry = errorCode === "EXPORT_FAILED" && job.attempts < 3;
    await withAuditTransaction(system, async (transaction) => {
      const changed = await select(`
        UPDATE audit_exports SET status = $status, error_code = $errorCode, finished_at = now()
        WHERE id = $id AND lease_id = $lease AND status = 'RUNNING' RETURNING id
      `, { id: job.id, lease, status: retry ? "QUEUED" : "FAILED", errorCode }, transaction);
      if (changed.length) await writeAuditEvent(system, event("failed", job.id, {
        errorCode, status: "FAILED", severity: "WARNING",
      }), transaction);
    });
  }
}

async function expireExports() {
  const expired = await select(`
    UPDATE audit_exports SET status = 'EXPIRED' WHERE status = 'READY' AND expires_at <= now()
    RETURNING storage_key, format
  `);
  for (const job of expired) await fs.rm(filename(job.storage_key, job.format), { force: true });
  await sequelize.query(`
    UPDATE audit_exports SET status = 'FAILED', error_code = 'EXPORT_LEASE_EXPIRED'
    WHERE attempts >= 3 AND status = 'RUNNING' AND started_at < now() - interval '5 minutes'
  `);
  let entries;
  try {
    entries = await fs.readdir(storage());
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const active = new Set((await select(`
    SELECT DISTINCT COALESCE(storage_key, lease_id) AS key FROM audit_exports
    WHERE status IN ('RUNNING','READY')
  `)).map((row) => row.key));
  for (const entry of entries) {
    const match = /^([a-f0-9-]{36})\.(csv|xlsx|json)$/.exec(entry);
    if (!match || active.has(match[1])) continue;
    const candidate = path.join(storage(), entry);
    const info = await fs.stat(candidate).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (info?.isFile() && Date.now() - info.mtimeMs >= 24 * 60 * 60 * 1000) {
      await fs.rm(candidate, { force: true });
    }
  }
}

module.exports = { createExport, listExports, downloadExport, runExport, expireExports, csv };
