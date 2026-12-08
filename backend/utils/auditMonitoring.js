const { invalid, select } = require("./auditQueries");
const { writeAuditEvent } = require("./auditService");

const rules = {
  failed_logins: { events: ["auth.login.failed"], threshold: 5, minutes: 15, severity: "HIGH", group: "ip" },
  unusual_authentication: { events: ["auth.login.success"], threshold: 4, minutes: 30, severity: "WARNING", group: "distinct_ip" },
  denied_access: { events: ["security.access_denied"], threshold: 5, minutes: 15, severity: "HIGH", group: "ip" },
  privilege_changes: { events: ["role.assigned", "role.permission_granted"], threshold: 1, minutes: 15, severity: "HIGH", group: "actor" },
  bulk_deletion: { events: [], action: "delete", threshold: 20, minutes: 15, severity: "HIGH", group: "actor" },
  bulk_exports: { events: ["audit.export.completed"], threshold: 10000, minutes: 60, severity: "HIGH", group: "rows" },
  configuration_changes: { events: ["audit.settings.updated", "app_settings.updated", "app_settings.deleted"], threshold: 1, minutes: 15, severity: "HIGH", group: "actor" },
  unexpected_requests: { events: ["system.request_failed"], threshold: 15, minutes: 15, severity: "WARNING", group: "ip" },
  integrity: { events: ["audit.integrity_failed", "audit.ingestion_failed"], threshold: 1, minutes: 15, severity: "CRITICAL", group: "actor" },
};

function alertRules(stored = {}) {
  return Object.fromEntries(Object.entries(rules).map(([key, rule]) => [
    key, { threshold: rule.threshold, minutes: rule.minutes, enabled: true, ...stored[key] },
  ]));
}

function validatePolicy(input) {
  const { retention_days, alert_rules } = input || {};
  if (retention_days !== null && (!Number.isInteger(retention_days) || retention_days < 30 || retention_days > 3650)) {
    throw invalid("Retention must be disabled or set to 30–3650 days");
  }
  if (!alert_rules || typeof alert_rules !== "object" || Array.isArray(alert_rules)) throw invalid("Invalid alert rules");
  const result = {};
  for (const [id, value] of Object.entries(alert_rules)) {
    if (!Object.hasOwn(rules, id) || typeof value?.enabled !== "boolean" ||
        !Number.isInteger(value.threshold) || value.threshold < 1 || value.threshold > 10000000 ||
        !Number.isInteger(value.minutes) || value.minutes < 1 || value.minutes > 1440) {
      throw invalid("Invalid alert rule");
    }
    result[id] = { enabled: value.enabled, threshold: value.threshold, minutes: value.minutes };
  }
  return { retention_days, alert_rules: alertRules(result) };
}

async function evaluateAlerts() {
  const [policy] = await select("SELECT alert_rules FROM audit_policies");
  for (const [key, configuration] of Object.entries(alertRules(policy.alert_rules))) {
    if (!configuration.enabled) continue;
    const rule = rules[key];
    const group = rule.group === "ip" ? "COALESCE(host(ip_address), 'unknown')" : "COALESCE(actor_id::text, 'system')";
    const count = rule.group === "distinct_ip" ? "COUNT(DISTINCT ip_address)" :
      rule.group === "rows" ? "SUM((metadata ->> 'row_count')::bigint)" : "COUNT(*)";
    // Inspect the current and preceding window so delayed events can trigger alerts.
    await select(`
      WITH grouped AS (
        SELECT ${group} AS grouping_key, organization_id, department_id,
          to_timestamp(floor(extract(epoch FROM occurred_at) / ($minutes::integer * 60)) * ($minutes::integer * 60)) AS window_start,
          max(id) AS event_id, max(occurred_at) AS occurred_at, ${count} AS event_count
        FROM audit_logs WHERE occurred_at >= now() - make_interval(mins => $minutes::integer * 2)
          AND (event_name = ANY($events::text[]) OR ($action::text IS NOT NULL AND action = $action))
        GROUP BY 1, 2, 3, 4 HAVING ${count} >= $threshold::integer
      )
      INSERT INTO audit_alerts (rule, grouping_key, organization_id, department_id, window_start, event_id, occurred_at, severity, event_count)
      SELECT $rule, jsonb_build_array(grouping_key, organization_id, department_id)::text, organization_id, department_id,
        window_start, event_id, occurred_at, $severity, LEAST(event_count, 2147483647) FROM grouped
      ON CONFLICT (rule, grouping_key, window_start)
      DO UPDATE SET event_count = GREATEST(audit_alerts.event_count, EXCLUDED.event_count)
      RETURNING id
    `, { ...configuration, events: rule.events, action: rule.action || null, severity: rule.severity, rule: key });
  }
}

let ingestionFailures = 0;
function noteIngestionFailure() {
  ingestionFailures++;
}

async function flushIngestionFailures() {
  const count = ingestionFailures;
  if (!count) return;
  await writeAuditEvent({ method: "JOB", auditRoute: "/audit/monitoring", audit: { source: "worker" } }, {
    name: "audit.ingestion_failed", action: "failed", module: "audit", resource: "audit",
    description: "One or more audit writes failed", category: "security",
    status: "FAILED", severity: "CRITICAL", metadata: { count },
  });
  ingestionFailures -= count;
}

module.exports = { alertRules, validatePolicy, evaluateAlerts, noteIngestionFailure, flushIngestionFailures };
