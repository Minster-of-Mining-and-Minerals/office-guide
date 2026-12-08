const { select } = require("./auditQueries");
const { writeAuditEvent } = require("./auditService");

async function revokeUserSessions(req, userId, transaction, preserveCurrent = false) {
  const [result] = await select(`
    WITH revoked AS (
      UPDATE audit_sessions SET revoked_at = now()
      WHERE user_id = $userId AND revoked_at IS NULL AND expires_at > now()
        AND id IS DISTINCT FROM $except::uuid RETURNING id
    ) SELECT count(*)::integer AS count FROM revoked
  `, {
    userId, except: preserveCurrent ? req.auditSession?.id || null : null,
  }, transaction);
  if (result.count) await writeAuditEvent(req, {
    name: "auth.sessions_revoked", action: "revoke", module: "authentication", category: "security",
    resource: "users", recordId: userId, description: "Revoked active sessions",
    severity: "HIGH", metadata: { count: result.count },
  }, transaction);
}

module.exports = { revokeUserSessions };
