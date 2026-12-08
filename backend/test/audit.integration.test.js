const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");

const database = process.env.AUDIT_TEST_DATABASE_URL;

test("audit log API and PostgreSQL integrity", { skip: !database }, async (t) => {
  const url = new URL(database);
  assert.match(url.hostname, /^(localhost|127\.0\.0\.1)$/);
  assert.match(url.pathname, /^\/office_guide_audit_[a-z0-9_]+$/);
  process.env.DATABASE_URL = database;
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.PORT = "0";
  process.env.SOCKET_PORT = "0";
  process.env.AUDIT_WORKER_ENABLED = "false";
  process.env.AUDIT_ORIGIN_SECRET = "audit-test-origin-secret";
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "office-guide-export-"));
  process.env.AUDIT_EXPORT_DIR = output;

  const bcrypt = require("bcrypt");
  const { sequelize, Sequelize, User, Role, UserRoles, Permission, RolePermission } = require("../models");
  const { select, listEvents } = require("../utils/auditQueries");
  const { writeAuditEvent } = require("../utils/auditService");
  const { runExport } = require("../utils/auditExports");
  const { evaluateAlerts } = require("../utils/auditMonitoring");
  const { signOrigin } = require("../utils/auditContext");
  t.after(async () => {
    await sequelize.close();
    for (const entry of await fs.readdir(output)) await fs.unlink(path.join(output, entry));
    await fs.rmdir(output);
  });

  const [schema] = await select("SELECT to_regclass('audit_policies') AS audit");
  if (!schema.audit) {
    const directory = path.resolve(__dirname, "../migrations");
    for (const file of (await fs.readdir(directory)).sort()) {
      if (file.endsWith("enterprise-audit.js")) {
        await sequelize.query("INSERT INTO app_settings (key,value) VALUES ('migration_fixture','{}')");
      }
      await require(path.join(directory, file)).up(sequelize.getQueryInterface(), Sequelize);
    }
    const [legacy] = await select("SELECT schema_version, event_name FROM audit_logs WHERE record_id = 'migration_fixture'");
    assert.deepEqual(legacy, { schema_version: 1, event_name: "app_settings.created" });
  }

  const password = "audit-integration-password";
  const suffix = randomUUID();
  const adminRole = await Role.findOne({ where: { name: "Super Admin" } }) ||
    await Role.create({ name: "Super Admin" });
  for (const permission of await Permission.findAll()) {
    await RolePermission.findOrCreate({ where: { role_id: adminRole.role_id, permission_id: permission.permission_id } });
  }
  const auditorRole = await Role.create({ name: `Scoped Auditor ${suffix}` });
  for (const permission of await Permission.findAll({ where: { resource: "audit", action: ["view", "export"] } })) {
    await RolePermission.create({ role_id: auditorRole.role_id, permission_id: permission.permission_id });
  }
  const managerRole = await Role.create({ name: `Identity Manager ${suffix}` });
  for (const permission of await Permission.findAll({
    where: { resource: ["users", "roles", "permissions"], action: "manage" },
  })) {
    await RolePermission.create({ role_id: managerRole.role_id, permission_id: permission.permission_id });
  }
  const hash = await bcrypt.hash(password, 4);
  const createUser = async (label, role) => {
    const user = await User.create({
      full_name: label, password: hash, email: `${label.toLowerCase()}-${suffix}@example.com`,
      is_active: true, is_first_logged_in: false,
    });
    if (role) await UserRoles.create({ user_id: user.user_id, role_id: role.role_id });
    return user;
  };

  const admin = await createUser("Admin", adminRole);
  const auditor = await createUser("Auditor", auditorRole);
  const ordinary = await createUser("Ordinary");
  const manager = await createUser("Manager", managerRole);
  const { appServer, legacySocketServer, io, legacyIo } = require("../app");
  t.after(async () => {
    await Promise.all([io.close(), legacyIo.close()]);
    legacySocketServer.close();
  });
  if (!appServer.listening) await once(appServer, "listening");
  const base = `http://127.0.0.1:${appServer.address().port}/api`;

  async function call(endpoint, { token, method = "GET", body, headers = {} } = {}) {
    const response = await fetch(base + endpoint, {
      method, body: body != null ? JSON.stringify(body) : undefined,
      headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    });
    const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    return { response, status: response.status, data };
  }

  async function signIn(user, attempt = password) {
    const origin = Buffer.from(JSON.stringify({
      ip: "192.0.2.42", agent: "Audit test browser", time: Date.now(),
    })).toString("base64url");
    return call("/auth/login", {
      method: "POST", body: { email: user.email, password: attempt },
      headers: { "x-office-origin": origin, "x-office-origin-signature": signOrigin(origin, process.env.AUDIT_ORIGIN_SECRET) },
    });
  }
  const login = await signIn(admin);
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const token = login.data.token;
  const auditorLogin = await signIn(auditor);
  assert.equal(auditorLogin.status, 200);
  const scopedToken = auditorLogin.data.token;
  const ordinaryLogin = await signIn(ordinary);
  assert.equal(ordinaryLogin.status, 200);
  const ordinaryToken = ordinaryLogin.data.token;
  const managerLogin = await signIn(manager);
  assert.equal(managerLogin.status, 200);
  const managerToken = managerLogin.data.token;
  const listenForEvent = async (name, id = null) => {
    for (let i = 0; i < 20; i++) {
      const [event] = await select("SELECT * FROM audit_logs WHERE event_name = $name AND ($id::uuid IS NULL OR request_id = $id) ORDER BY id DESC LIMIT 1", { name, id });
      if (event) return event;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`Missing audit event ${name}`);
  };

  await t.test("records authentication and denied access without credentials", async () => {
    assert.equal((await call("/audit-logs")).status, 401);
    assert.equal((await call("/audit-logs", { token: ordinaryToken })).status, 403);
    const failed = await signIn(admin, "not-the-password");
    assert.equal(failed.status, 401);
    const failure = await listenForEvent("auth.login.failed", failed.response.headers.get("x-request-id"));
    assert.equal(failure.status, "FAILED");
    assert.equal(failure.ip_address, "192.0.2.42");
    const success = await listenForEvent("auth.login.success", login.response.headers.get("x-request-id"));
    assert.equal(success.actor_id, admin.user_id);
    assert.ok(success.actor_roles.includes("Super Admin"));
    assert.equal(success.ip_address, "192.0.2.42");
    const denied = await listenForEvent("security.access_denied");
    assert.equal(denied.status, "DENIED");
    const created = (await select("SELECT * FROM audit_logs WHERE resource='users' AND record_id = $id AND action='create'", { id: admin.user_id }))[0];
    assert.ok(created);
    for (const field of ["password", "email", "phone_number"]) assert.ok(!Object.hasOwn(created.after_data, field));
  });

  await t.test("blocks privilege changes by ordinary identity administrators", async () => {
    const [auditPermission] = await Permission.findAll({ where: { resource: "audit", action: "view" } });
    assert.equal((await call(`/users/${admin.user_id}/reset-password`, { token: managerToken, method: "POST" })).status, 403);
    assert.equal((await call("/user-roles/assign", {
      token: managerToken, method: "POST", body: { user_id: manager.user_id, role_ids: [adminRole.role_id] },
    })).status, 403);
    assert.equal((await call("/roles", {
      token: managerToken, method: "POST", body: { name: "Unauthorized audit role", permission_ids: [auditPermission.permission_id] },
    })).status, 403);
    assert.equal((await call(`/permissions/toggle/${auditPermission.permission_id}`, {
      token: managerToken, method: "PUT",
    })).status, 403);
    assert.equal((await call("/audit-logs", { token: managerToken })).status, 403);
  });

  const scope = `scope-${suffix}`;
  const floorA = randomUUID();
  const floorB = randomUUID();
  const floorC = randomUUID();
  await select(`
    WITH scopes AS (
      INSERT INTO audit_scopes VALUES ($scope, 'department-a','A'), ($scope,'department-b','B'),
        ($other, 'department-a','Other organization') RETURNING *
    ), members AS (
      INSERT INTO audit_memberships SELECT $user, organization_id, department_id FROM scopes
      WHERE organization_id = $scope AND department_id = 'department-a'
    )
    INSERT INTO audit_resource_scopes
    SELECT 'floors', CASE WHEN organization_id = $other THEN $floorC
      WHEN department_id = 'department-a' THEN $floorA ELSE $floorB END, organization_id, department_id FROM scopes
    RETURNING record_id
  `, { scope, other: `${scope}-other`, user: auditor.user_id, floorA, floorB, floorC });

  await t.test("captures committed create, update, delete and rolls back database changes atomically", async () => {
    const start = Math.floor(Math.random() * 100000) + 100;
    await sequelize.query("INSERT INTO floors (floor_id, floor_number, name) VALUES ($a,$n,'Audit floor A'),($b,$m,'Audit floor B'),($c,$j,'Audit floor C')",
      { bind: { a: floorA, b: floorB, c: floorC, n: start, m: start + 1, j: start + 2 } });
    const old = await call(`/floors/${floorA}`, { token, method: "PATCH", body: { name: "Audit floor updated" } });
    assert.equal(old.status, 200, JSON.stringify(old.data));
    const [updated] = await select("SELECT * FROM audit_logs WHERE resource='floors' AND record_id=$id AND action='update'", { id: floorA });
    assert.equal(updated.before_data.name, "Audit floor A");
    assert.equal(updated.after_data.name, "Audit floor updated");
    assert.equal(updated.actor_id, admin.user_id);
    await assert.rejects(sequelize.transaction(async (transaction) => {
      await sequelize.query("UPDATE floors SET name='Rolled back' WHERE floor_id=$id", { bind: { id: floorA }, transaction });
      throw new Error("rollback");
    }), /rollback/);
    assert.equal((await select("SELECT id FROM audit_logs WHERE after_data ->> 'name' = 'Rolled back'")).length, 0);
    assert.equal((await call(`/floors/${floorB}`, { token, method: "DELETE" })).status, 200);
    assert.equal((await select("SELECT id FROM audit_logs WHERE record_id=$id AND action='delete'", { id: floorB })).length, 1);

    await assert.rejects(sequelize.query("UPDATE audit_logs SET description='altered'"), /append-only/);
    await assert.rejects(sequelize.query("DELETE FROM audit_logs"), /append-only/);
    await assert.rejects(sequelize.query("TRUNCATE audit_logs"), /append-only/);
  });

  await t.test("applies scope on detail, search, sorting, overview, and export", async () => {
    const scoped = await call("/audit-logs?limit=1&search=Audit&module=floors&sort=occurred_at&direction=asc", { token: scopedToken });
    assert.equal(scoped.status, 200, JSON.stringify(scoped.data));
    assert.equal(scoped.data.data.results[0].record_id, floorA);
    assert.ok(scoped.data.data.nextCursor);
    const next = await call(`/audit-logs?limit=1&search=Audit&module=floors&sort=occurred_at&direction=asc&cursor=${scoped.data.data.nextCursor}`, { token: scopedToken });
    assert.equal(next.status, 200, JSON.stringify(next.data));
    assert.notEqual(next.data.data.results[0].id, scoped.data.data.results[0].id);
    const otherEvents = await select("SELECT id FROM audit_logs WHERE record_id=ANY($ids::text[])", { ids: [floorB, floorC] });
    for (const other of otherEvents) {
      assert.equal((await call(`/audit-logs/${other.id}`, { token: scopedToken })).status, 404);
    }
    const detail = await call(`/audit-logs/${next.data.data.results[0].id}`, { token: scopedToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.data.ip_address, null);
    const overview = await call("/audit-logs/overview?module=floors", { token: scopedToken });
    assert.equal(overview.status, 200, JSON.stringify(overview.data));
    assert.equal(overview.data.data.summary.total, 2);
    assert.equal((await call("/audit-logs?ip=192.0.2.42", { token: scopedToken })).status, 403);
    assert.equal((await call("/audit-logs/exports", { token: ordinaryToken, method: "POST", body: { filters: {}, format: "json" } })).status, 403);

    for (const format of ["json", "csv", "xlsx"]) {
      const job = await call("/audit-logs/exports", { token: scopedToken, method: "POST", body: { format, filters: { module: "floors" } } });
      assert.equal(job.status, 202, JSON.stringify(job.data));
      await runExport();
      const id = job.data.data.id;
      const download = await call(`/audit-logs/exports/${id}/download`, { token: scopedToken });
      assert.equal(download.status, 200, `${format} ${JSON.stringify(download.data)}`);
      if (format === "json") assert.ok(download.data.events.every((event) => event.record_id === floorA));
      if (format === "csv") assert.match(await download.response.text(), /Audit floor A/);
      if (format === "xlsx") assert.equal(Buffer.from(await download.response.arrayBuffer()).readUInt32LE(), 0x04034b50);
      assert.equal((await call(`/audit-logs/exports/${id}/download`, { token })).status, 404);
    }
    const viewer = { user_id: auditor.user_id, permissions: ["audit:view"] };
    assert.ok((await listEvents({ limit: "100" }, viewer)).results.every((row) => row.record_id === floorA));
  });

  await t.test("handles deduplication, alert configuration and logout revocation", async () => {
    const request = { method: "JOB", audit: { request_id: randomUUID(), source: "worker" } };
    const event = {
      name: "audit.test.duplicate", module: "audit", resource: "test", action: "create",
      metadata: { nested: [{ refreshToken: "never-store-me", visible: true }] },
    };
    await writeAuditEvent(request, event);
    await writeAuditEvent(request, event);
    const rows = await select("SELECT metadata FROM audit_logs WHERE request_id=$id", { id: request.audit.request_id });
    assert.deepEqual(rows, [{ metadata: { nested: [{ visible: true }] } }]);

    const policy = await call("/audit-logs/settings", { token });
    assert.equal(policy.status, 200, JSON.stringify(policy.data));
    policy.data.data.alert_rules.failed_logins.threshold = 1;
    assert.equal((await call("/audit-logs/settings", { token, method: "PATCH", body: policy.data.data })).status, 200);
    await evaluateAlerts();
    const alerts = await call("/audit-logs/alerts", { token });
    assert.equal(alerts.status, 200, JSON.stringify(alerts.data));
    const failed = alerts.data.data.find((alert) => alert.rule === "failed_logins");
    assert.ok(failed);
    assert.equal((await call(`/audit-logs/alerts/${failed.id}`, { token, method: "PATCH", body: { state: "RESOLVED" } })).status, 200);
    assert.equal((await call("/auth/logout", { token, method: "POST" })).status, 200);
    assert.equal((await call("/audit-logs", { token })).status, 401);
    assert.ok(await listenForEvent("auth.logout"));
  });

  await t.test("retention only deletes expired checkpointed rows and audits the purge", async () => {
    const [old] = await select(`
      INSERT INTO audit_logs (occurred_at, action, resource, record_id, changed_fields)
      VALUES (now() - interval '400 days', 'create', 'retention_test', $id, '{}') RETURNING id
    `, { id: suffix });
    const [checkpoint] = await select(`
      INSERT INTO audit_checkpoints (first_id, last_id, event_count, digest)
      VALUES ($id, $id, 1, 'integration-suite') RETURNING id
    `, { id: old.id });
    const [disabled] = await select("SELECT audit_purge_batch($id) AS removed", { id: checkpoint.id });
    assert.equal(disabled.removed, 0);
    await sequelize.query("UPDATE audit_policies SET retention_days = 365");
    const [enabled] = await select("SELECT audit_purge_batch($id) AS removed", { id: checkpoint.id });
    assert.equal(enabled.removed, 1);
    assert.equal((await select("SELECT id FROM audit_logs WHERE id = $id", { id: old.id })).length, 0);
    const purge = await listenForEvent("audit.retention.purged");
    assert.equal(purge.record_id, checkpoint.id);
    await sequelize.query("UPDATE audit_policies SET retention_days = NULL");
  });
});
