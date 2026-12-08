-- Execute as the database owner after migrating. Supply a separately
-- provisioned, non-owner login role with psql -v runtime_role=office_runtime.
\set ON_ERROR_STOP on
BEGIN;
GRANT USAGE ON SCHEMA public TO :"runtime_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, user_types, roles, permissions, user_roles, role_permissions,
  floors, offices, displays, announcements, announcement_floors, app_settings
TO :"runtime_role";
GRANT SELECT ON audit_logs, audit_scopes, audit_memberships, audit_resource_scopes TO :"runtime_role";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_logs FROM :"runtime_role";
GRANT SELECT, INSERT, UPDATE ON audit_sessions, audit_exports, audit_alerts TO :"runtime_role";
GRANT SELECT, UPDATE ON audit_policies TO :"runtime_role";
GRANT EXECUTE ON FUNCTION audit_append_event(jsonb) TO :"runtime_role";
COMMIT;
