const { sequelize, Sequelize } = require("../models");

const columns = `
  id::text AS id, event_uid, event_name, occurred_at, actor_id, actor_name, actor_roles, actor_type,
  action, resource, record_id, record_label, category, module, description, status, severity,
  organization_id, department_id, source, request_id, correlation_id
`;
const detailColumns = `
  schema_version, ingested_at, changed_fields, before_data, after_data,
  request, ip_address, user_agent, http_status, session_id, error_code, reason, metadata
`;
const sortColumns = {
  occurred_at: "occurred_at",
  actor_name: "COALESCE(actor_name, '')",
  module: "COALESCE(module, '')",
  status: "status",
  severity: "(CASE severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'WARNING' THEN 2 ELSE 1 END)",
  action: "action",
};
const exact = {
  actor: "actor_id::text", role: "actor_roles", organization: "organization_id",
  department: "department_id", module: "module", action: "event_name", resource: "resource",
  record: "record_id", status: "status", severity: "severity", ip: "host(ip_address)",
  source: "source", event: "event_uid::text", request: "request_id::text",
  category: "category",
};
const sensitiveFilters = new Set(["ip"]);

const has = (user, action) => user.permissions.includes(`audit:${action}`);
const select = (sql, bind = {}, transaction) =>
  sequelize.query(sql, { bind, type: Sequelize.QueryTypes.SELECT, transaction });

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function filterEvents(input, user) {
  const bind = {};
  const clauses = [];
  const add = (name, value, clause) => {
    bind[name] = value;
    clauses.push(clause);
  };
  const text = (key, max = 200) => {
    const value = input[key];
    if (value == null || value === "") return undefined;
    if (typeof value !== "string" || value.length > max) throw invalid("Invalid audit filter");
    return value;
  };
  if (!has(user, "view_all")) {
    add("viewer", user.user_id, `EXISTS (
      SELECT FROM audit_memberships m WHERE m.user_id = $viewer::uuid
      AND m.organization_id = audit_logs.organization_id AND m.department_id = audit_logs.department_id
    )`);
  }
  if (!has(user, "view_security")) clauses.push("category <> 'security'");
  for (const [key, operation] of [["from", ">="], ["to", "<"]]) {
    const value = text(key, 40);
    if (value) {
      const time = Date.parse(value);
      if (!Number.isFinite(time)) throw invalid("Invalid audit date range");
      add(key, new Date(time).toISOString(), `occurred_at ${operation} $${key}::timestamptz`);
    }
  }
  if (bind.from && bind.to && bind.from >= bind.to) throw invalid("Invalid audit date range");

  for (const [key, sql] of Object.entries(exact)) {
    const value = text(key);
    if (!value) continue;
    if (sensitiveFilters.has(key) && !has(user, "view_sensitive")) {
      throw Object.assign(new Error("Access denied"), { status: 403 });
    }
    const predicate = key === "role" ? "$role = ANY(actor_roles)"
      : key === "action" ? "($action = action OR $action = event_name)"
      : `${sql} = $${key}`;
    add(key, value, predicate);
  }
  const search = text("search")?.trim();
  if (search) add("search", search, `to_tsvector('simple', COALESCE(actor_name, '') || ' ' ||
    COALESCE(record_label, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(event_name, '') || ' ' || record_id)
    @@ plainto_tsquery('simple', $search)`);
  return { clauses, bind };
}

function where(clauses) {
  return clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
}

function parseCursor(raw, sort, direction) {
  try {
    if (typeof raw !== "string" || raw.length > 1400) throw invalid("Invalid audit cursor");
    const cursor = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (cursor.sort !== sort || cursor.direction !== direction || !/^[1-9]\d{0,18}$/.test(cursor.id) ||
      BigInt(cursor.id) > 9223372036854775807n ||
      (sort === "severity" ? !Number.isInteger(cursor.value) : typeof cursor.value !== "string") ||
      (sort === "occurred_at" && !Number.isFinite(Date.parse(cursor.value)))) {
      throw invalid("Invalid audit cursor");
    }
    return cursor;
  } catch {
    throw invalid("Invalid audit cursor");
  }
}

const encodeCursor = (row, sort, direction) => Buffer.from(JSON.stringify({
  id: row.id, value: row.cursor_value, sort, direction,
})).toString("base64url");

async function listEvents(input, user, maxId) {
  const { bind, clauses } = filterEvents(input, user);
  const sort = input.sort || "occurred_at";
  if (!Object.hasOwn(sortColumns, sort)) throw invalid("Invalid audit sort");
  const field = sortColumns[sort];
  const direction = input.direction || "desc";
  if (direction !== "asc" && direction !== "desc") throw invalid("Invalid audit sort direction");
  const limit = Number(input.limit ?? 25);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid("Invalid page size");
  bind.limit = limit + 1;
  if (maxId != null) {
    bind.maxId = maxId;
    clauses.push("audit_logs.id <= $maxId::bigint");
  }
  if (input.cursor) {
    const cursor = parseCursor(input.cursor, sort, direction);
    bind.cursorId = cursor.id;
    bind.cursorValue = cursor.value;
    clauses.push(`(${field}, audit_logs.id) ${direction === "asc" ? ">" : "<"} ($cursorValue, $cursorId::bigint)`);
  }
  if (input.view === "users") clauses.push("actor_id IS NOT NULL");

  const rows = await select(`
    SELECT ${columns}, ${sort === "occurred_at" ? "occurred_at::text" : field} AS cursor_value,
      ${has(user, "view_sensitive") ? "host(ip_address)" : "NULL::text"} AS ip_address
    FROM audit_logs ${where(clauses)}
    ORDER BY ${field} ${direction}, audit_logs.id ${direction} LIMIT $limit
  `, bind);
  const next = rows.length > limit;
  if (next) rows.pop();
  return {
    results: rows.map(({ cursor_value, ...row }) => row),
    nextCursor: next ? encodeCursor(rows.at(-1), sort, direction) : null,
  };
}

function maskDetail(row, user) {
  if (has(user, "view_sensitive")) return row;
  const redact = (data) => {
    if (!data) return data;
    const result = { ...data };
    for (const field of ["contact_person", "contact_phone", "phone", "email"]) delete result[field];
    return result;
  };
  return {
    ...row, ip_address: null, user_agent: null, session_id: null,
    before_data: redact(row.before_data), after_data: redact(row.after_data),
  };
}

async function eventDetail(id, user) {
  const { clauses, bind } = filterEvents({}, user);
  clauses.push("audit_logs.id = $id::bigint");
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw invalid("Invalid audit event ID");
  const [event] = await select(`SELECT ${columns}, ${detailColumns} FROM audit_logs ${where(clauses)}`, { ...bind, id });
  return event && maskDetail(event, user);
}

function relatedEvents(event, user) {
  const { clauses, bind } = filterEvents({}, user);
  clauses.push(`audit_logs.id <> $id::bigint AND
    ((resource = $resource AND record_id = $recordId) OR correlation_id = $correlation::uuid)`);
  return select(`SELECT ${columns} FROM audit_logs ${where(clauses)} ORDER BY occurred_at DESC, audit_logs.id DESC LIMIT 40`, {
    ...bind, id: event.id, resource: event.resource, recordId: event.record_id, correlation: event.correlation_id,
  });
}

async function eventOverview(input, user) {
  const { clauses, bind } = filterEvents(input, user);
  // All panels use the identical permission and date predicate in one database snapshot.
  const [result] = await select(`
    WITH events AS MATERIALIZED (
      SELECT occurred_at, actor_id, actor_name, module, department_id, organization_id, action, status, severity, category
      FROM audit_logs ${where(clauses)}
    )
    SELECT (SELECT jsonb_build_object(
      'total', count(*), 'activeUsers', count(DISTINCT actor_id),
      'success', count(*) FILTER (WHERE status = 'SUCCESS'),
      'failed', count(*) FILTER (WHERE status = 'FAILED'),
      'denied', count(*) FILTER (WHERE status = 'DENIED'),
      'critical', count(*) FILTER (WHERE severity = 'CRITICAL' AND category = 'security')
    ) FROM events) AS summary,
    (SELECT jsonb_agg(series ORDER BY label) FROM (
      SELECT date_trunc('day', occurred_at AT TIME ZONE 'UTC')::date AS label, count(*) AS count
      FROM events GROUP BY 1 ORDER BY 1 DESC LIMIT 90
    ) series) AS timeline,
    (SELECT jsonb_agg(series ORDER BY count DESC) FROM (
      SELECT COALESCE(module,'other') AS label, count(*) AS count FROM events GROUP BY 1 ORDER BY 2 DESC LIMIT 8
    ) series) AS modules,
    (SELECT jsonb_agg(series ORDER BY count DESC) FROM (
      SELECT COALESCE(scope.label, 'unassigned') AS label, count(*) AS count FROM events e
      LEFT JOIN audit_scopes scope USING (organization_id, department_id) GROUP BY 1 ORDER BY 2 DESC LIMIT 8
    ) series) AS departments,
    (SELECT jsonb_agg(series ORDER BY count DESC) FROM (
      SELECT action AS label, count(*) AS count FROM events GROUP BY 1 ORDER BY 2 DESC LIMIT 8
    ) series) AS actions,
    (SELECT jsonb_agg(series ORDER BY count DESC) FROM (
      SELECT max(actor_name) AS label, count(*) AS count FROM events
      WHERE actor_id IS NOT NULL GROUP BY actor_id ORDER BY 2 DESC LIMIT 8
    ) series) AS actors
  `, bind);
  return result;
}

async function accessSnapshot(user) {
  const scope = has(user, "view_all") ? [] : await select(`
    SELECT organization_id, department_id FROM audit_memberships WHERE user_id = $id ORDER BY 1, 2
  `, { id: user.user_id });
  return {
    global: has(user, "view_all"),
    security: has(user, "view_security"),
    sensitive: has(user, "view_sensitive"),
    scope,
  };
}

module.exports = {
  columns, detailColumns, has, select, invalid, filterEvents, where, listEvents, maskDetail,
  eventDetail, relatedEvents, eventOverview, accessSnapshot,
};
