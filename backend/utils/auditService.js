const { sequelize, Sequelize } = require("../models");
const { withAuditTransaction } = require("./auditTransaction");
const { auditActor, clean } = require("./auditContext");

async function writeAuditEvent(req, event, transaction) {
  const context = auditActor(req, event.actor);
  const scope = event.scope || {};
  const entry = {
    actor_id: context.id,
    actor_name: context.name,
    request: context.request,
    event_name: event.name,
    action: event.action,
    module: event.module,
    resource: event.resource,
    record_id: String(event.recordId || context.id || context.request_id),
    record_label: clean(event.label, 160),
    description: clean(event.description, 300),
    category: event.category || "audit",
    status: event.status || "SUCCESS",
    severity: event.severity || "INFO",
    http_status: event.httpStatus,
    error_code: event.errorCode,
    organization_id: scope.organization_id,
    department_id: scope.department_id,
    metadata: event.metadata || {},
    dedup_key: event.dedupKey || `${context.request_id}:${event.name}`,
  };

  const append = (tx) => sequelize.query("SELECT audit_append_event($entry::jsonb)", {
    type: Sequelize.QueryTypes.SELECT,
    transaction: tx,
    bind: { entry: JSON.stringify(entry) },
  });
  return transaction ? append(transaction) : withAuditTransaction(req, append, event.actor);
}

async function reportAuditFailure(req, event) {
  try {
    await writeAuditEvent(req, event);
  } catch (error) {
    require("./auditMonitoring").noteIngestionFailure();
    console.error(JSON.stringify({
      event: "audit.ingestion_failed", requestId: req.audit?.request_id,
      eventName: event.name, code: error.original?.code || "AUDIT_WRITE_FAILED",
    }));
  }
}

function observeApiOutcome(req, res, next) {
  // Public kiosk reads generate no audit events.
  if (req.path.startsWith("/public/") || req.path.startsWith("/uploads/")) return next();
  const group = /^\/(users|roles|user-roles|permissions|auth|change-password|floors|offices|announcements|settings|audit-logs)(?:\/|$)/.exec(req.path)?.[1];
  if (group) req.auditMount = `/api/${group}`;
  if (req.path === "/auth/login") req.auditRoute = "/api/auth/login";
  const bulk = {
    "/offices/reorder": ["offices.reordered", "offices", "Reordered offices"],
    "/announcements/reorder": ["announcements.reordered", "announcements", "Reordered announcements"],
    "/announcements/bulk-visibility": ["announcements.bulk_visibility_updated", "announcements", "Updated announcement visibility in bulk"],
  }[req.path];
  res.once("finish", () => {
    if (bulk && res.statusCode >= 200 && res.statusCode < 300) {
      const [name, module, description] = bulk;
      void reportAuditFailure(req, {
        name, module, description, resource: module, action: "update", category: "data", httpStatus: res.statusCode,
      });
    }
    if (req.auditOutcomeRecorded || res.statusCode < 400) return;
    const auth = req.auditRoute === "/api/auth/login";
    const denied = [401, 403, 429].includes(res.statusCode) && !auth;
    if (!req.route && !req.auditRoute && !denied && res.statusCode < 500) return;
    const name = auth ? "auth.login.failed" : denied ? "security.access_denied" : "system.request_failed";
    void reportAuditFailure(req, {
      name,
      action: auth ? "login" : denied ? "access" : "request",
      module: auth ? "authentication" : "system",
      resource: auth ? "authentication" : "api_request",
      description: auth ? "Sign-in attempt failed" : denied ? "Request access denied" : "Request failed",
      category: auth || denied ? "security" : "system",
      status: denied || req.auditErrorCode === "ACCOUNT_INACTIVE" ? "DENIED" : "FAILED",
      severity: auth || denied || res.statusCode >= 500 ? "WARNING" : "INFO",
      httpStatus: res.statusCode,
      errorCode: req.auditErrorCode || `HTTP_${res.statusCode}`,
    });
  });
  next();
}

module.exports = { writeAuditEvent, reportAuditFailure, observeApiOutcome };
