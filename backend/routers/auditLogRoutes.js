const router = require("express").Router();
const { sequelize } = require("../models");
const { isUuid, authenticateToken, checkPermission } = require("../middlewares/authMiddleware");
const { limitAuditRequests } = require("../middlewares/auditAccess");
const { withAuditTransaction } = require("../utils/auditTransaction");
const { writeAuditEvent } = require("../utils/auditService");
const queries = require("../utils/auditQueries");
const { createExport, listExports, downloadExport } = require("../utils/auditExports");
const { alertRules, validatePolicy } = require("../utils/auditMonitoring");

router.use(authenticateToken, limitAuditRequests({ max: 180, windowSeconds: 60 }), (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/access", (req, res) => {
  res.json({ data: req.user.is_first_logged_in ? [] : req.user.permissions.filter((key) => key.startsWith("audit:")) });
});
router.use((req, res, next) => req.user.is_first_logged_in
  ? res.status(403).json({ message: "Change the temporary password first" })
  : next());
router.use(checkPermission("audit", "view"));

function entry(req, name, description, recordId, extra = {}, transaction) {
  return writeAuditEvent(req, {
    name: `audit.${name}`, module: "audit", action: name.split(".").at(-1),
    resource: "audit", description, recordId, ...extra,
  }, transaction);
}

router.get("/", async (req, res) => {
  const data = await queries.listEvents(req.query, req.user);
  await entry(req, "logs.viewed", "Viewed audit log");
  res.json({ data });
});

router.get("/overview", async (req, res) => {
  const data = await queries.eventOverview(req.query, req.user);
  await entry(req, "overview.viewed", "Viewed audit overview");
  res.json({ data });
});

router.get("/alerts", checkPermission("audit", "view_security"), async (req, res) => {
  const { bind, clauses } = queries.filterEvents(req.query, req.user);
  clauses.push("audit_logs.id = alert.event_id");
  const data = await queries.select(`
    SELECT alert.id, alert.rule, alert.event_id::text, alert.occurred_at, alert.severity, alert.event_count, alert.state
    FROM audit_alerts alert WHERE EXISTS (SELECT FROM audit_logs ${queries.where(clauses)})
    ORDER BY alert.occurred_at DESC LIMIT 100
  `, bind);
  await entry(req, "alerts.viewed", "Viewed security alerts");
  res.json({ data });
});

router.patch("/alerts/:id", checkPermission("audit", "view_security"), checkPermission("audit", "manage_alerts"), async (req, res) => {
  const { id } = req.params;
  const state = req.body?.state;
  if (!isUuid(id) || !["ACKNOWLEDGED", "RESOLVED"].includes(state)) throw queries.invalid("Invalid alert update");

  const { bind, clauses } = queries.filterEvents({}, req.user);
  clauses.push("audit_logs.id = $id::uuid", "state <> 'RESOLVED'", "state <> $state");
  const data = await withAuditTransaction(req, async (transaction) => {
    const [alert] = await queries.select(`
      UPDATE audit_alerts AS audit_logs SET state = $state, updated_by = $userId, updated_at = now()
      ${queries.where(clauses)} RETURNING id, state, organization_id, department_id
    `, { ...bind, id, state, userId: req.user.user_id }, transaction);
    if (alert) await entry(req, `alert.${state.toLowerCase()}`, "Updated security alert", id, {
      scope: alert, severity: "HIGH",
    }, transaction);
    return alert;
  });
  if (!data) return res.status(404).json({ message: "Alert unavailable" });
  res.json({ data });
});

router.get("/exports", checkPermission("audit", "export"), async (req, res) => {
  const data = await listExports(req.user);
  await entry(req, "exports.viewed", "Viewed audit export history");
  res.json({ data });
});
router.post("/exports", checkPermission("audit", "export"), async (req, res) => {
  res.status(202).json({ data: await createExport(req) });
});
router.get("/exports/:id/download", checkPermission("audit", "export"), downloadExport);

const managePolicy = [checkPermission("audit", "view_all"), (req, res, next) => (
  queries.has(req.user, "manage_retention") || queries.has(req.user, "manage_alerts")
    ? next()
    : res.status(403).json({ message: "Access denied" })
)];
router.get("/settings", ...managePolicy, async (req, res) => {
  const [policy] = await queries.select("SELECT retention_days, alert_rules FROM audit_policies");
  await entry(req, "settings.viewed", "Viewed audit settings");
  res.json({ data: { ...policy, alert_rules: alertRules(policy.alert_rules) } });
});

router.patch("/settings", ...managePolicy, async (req, res) => {
  const input = req.body;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw queries.invalid("Invalid audit settings");
  const retention = Object.hasOwn(input, "retention_days");
  const alerts = Object.hasOwn(input, "alert_rules");
  if ((!retention && !alerts) || Object.keys(input).some((key) => !["retention_days", "alert_rules"].includes(key))) {
    throw queries.invalid("Invalid audit settings");
  }
  if ((retention && !queries.has(req.user, "manage_retention")) || (alerts && !queries.has(req.user, "manage_alerts"))) {
    return res.status(403).json({ message: "Access denied" });
  }
  const policy = await withAuditTransaction(req, async (transaction) => {
    const [before] = await queries.select("SELECT retention_days, alert_rules FROM audit_policies FOR UPDATE", {}, transaction);
    const after = validatePolicy({ ...before, ...input });
    await sequelize.query(`
      UPDATE audit_policies SET retention_days = $retention, alert_rules = $rules::jsonb, updated_at = now()
    `, { bind: { retention: after.retention_days, rules: JSON.stringify(after.alert_rules) }, transaction });
    await entry(req, "settings.updated", "Updated audit retention and alert rules", undefined, {
      severity: "HIGH", metadata: { before, after },
    }, transaction);
    return after;
  });
  res.json({ data: policy });
});

router.get("/:id", async (req, res) => {
  const data = await queries.eventDetail(req.params.id, req.user);
  if (!data) return res.status(404).json({ message: "Audit event not found" });
  const related = await queries.relatedEvents(data, req.user);
  await entry(req, "event.viewed", "Viewed audit event details", data.id);
  res.json({ data: { ...data, related } });
});

router.post("/:id/copy", checkPermission("audit", "export"), async (req, res) => {
  const data = await queries.eventDetail(req.params.id, req.user);
  if (!data) return res.status(404).json({ message: "Audit event not found" });
  const safeUser = { ...req.user, permissions: req.user.permissions.filter((permission) => permission !== "audit:view_sensitive") };
  await entry(req, "event.copied", "Copied audit event JSON", data.id);
  res.json({ data: queries.maskDetail(data, safeUser) });
});

module.exports = router;
