"use strict";

const actions = ["view", "view_all", "view_security", "view_sensitive", "export", "manage_alerts", "manage_retention"];

module.exports = {
  async up({ sequelize }) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        ALTER TABLE permissions DROP CONSTRAINT IF EXISTS permissions_resource_key;
        ALTER TABLE permissions ADD CONSTRAINT permissions_resource_action_key UNIQUE (resource, action);

        CREATE TABLE audit_scopes (
          organization_id text NOT NULL,
          department_id text NOT NULL,
          label text NOT NULL,
          PRIMARY KEY (organization_id, department_id)
        );
        CREATE TABLE audit_memberships (
          user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
          organization_id text NOT NULL,
          department_id text NOT NULL,
          PRIMARY KEY (user_id, organization_id, department_id),
          FOREIGN KEY (organization_id, department_id) REFERENCES audit_scopes
        );
        CREATE TABLE audit_resource_scopes (
          resource text NOT NULL,
          record_id text NOT NULL,
          organization_id text NOT NULL,
          department_id text NOT NULL,
          PRIMARY KEY (resource, record_id),
          FOREIGN KEY (organization_id, department_id) REFERENCES audit_scopes
        );
        CREATE TABLE audit_sessions (
          id uuid PRIMARY KEY,
          user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
          expires_at timestamptz NOT NULL,
          revoked_at timestamptz
        );
        CREATE INDEX audit_sessions_expiration ON audit_sessions (expires_at);
        CREATE TABLE audit_policies (
          id boolean PRIMARY KEY DEFAULT true CHECK (id),
          retention_days integer CHECK (retention_days BETWEEN 30 AND 3650),
          alert_rules jsonb NOT NULL DEFAULT '{}',
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO audit_policies DEFAULT VALUES;

        ALTER TABLE audit_logs
          ADD COLUMN event_uid uuid DEFAULT gen_random_uuid(),
          ADD COLUMN schema_version smallint NOT NULL DEFAULT 1,
          ADD COLUMN event_name text,
          ADD COLUMN module text,
          ADD COLUMN description text,
          ADD COLUMN actor_roles text[] NOT NULL DEFAULT '{}',
          ADD COLUMN actor_type text,
          ADD COLUMN organization_id text,
          ADD COLUMN department_id text,
          ADD COLUMN status text NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS','FAILED','DENIED')),
          ADD COLUMN severity text NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','WARNING','HIGH','CRITICAL')),
          ADD COLUMN ip_address inet,
          ADD COLUMN user_agent text,
          ADD COLUMN http_status smallint,
          ADD COLUMN source text,
          ADD COLUMN request_id uuid,
          ADD COLUMN correlation_id uuid,
          ADD COLUMN session_id uuid,
          ADD COLUMN error_code text,
          ADD COLUMN reason text,
          ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}',
          ADD COLUMN category text NOT NULL DEFAULT 'data' CHECK (category IN ('data','security','audit','system')),
          ADD COLUMN ingested_at timestamptz,
          ADD COLUMN dedup_key text;
        CREATE UNIQUE INDEX audit_logs_event_uid ON audit_logs (event_uid);
        CREATE UNIQUE INDEX audit_logs_dedup_key ON audit_logs (dedup_key);
        CREATE INDEX audit_logs_time ON audit_logs (occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_category_time ON audit_logs (category, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_scope_time ON audit_logs (organization_id, department_id, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_actor_time ON audit_logs (actor_id, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_module_time ON audit_logs (module, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_status_time ON audit_logs (status, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_severity_time ON audit_logs (severity, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_resource_time ON audit_logs (resource, record_id, occurred_at DESC, id DESC);
        CREATE INDEX audit_logs_correlation ON audit_logs (correlation_id, occurred_at, id);
        CREATE INDEX audit_logs_request ON audit_logs (request_id);
        CREATE INDEX audit_logs_search ON audit_logs USING gin (
          to_tsvector('simple', COALESCE(actor_name, '') || ' ' || COALESCE(record_label, '') || ' ' ||
            COALESCE(description, '') || ' ' || COALESCE(event_name, '') || ' ' || record_id)
        );

        CREATE TABLE audit_alerts (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          rule text NOT NULL,
          event_id bigint,
          occurred_at timestamptz NOT NULL,
          severity text NOT NULL,
          grouping_key text NOT NULL,
          window_start timestamptz NOT NULL,
          event_count integer NOT NULL,
          organization_id text,
          department_id text,
          state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
          updated_by uuid,
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (rule, grouping_key, window_start)
        );
        CREATE INDEX audit_alerts_time ON audit_alerts (occurred_at DESC, id);
        CREATE TABLE audit_exports (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          requester_id uuid NOT NULL,
          requester_name text NOT NULL,
          format text NOT NULL CHECK (format IN ('csv','xlsx','json')),
          filters jsonb NOT NULL,
          access_snapshot jsonb NOT NULL,
          status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','READY','FAILED','EXPIRED')),
          attempts integer NOT NULL DEFAULT 0,
          row_count integer,
          enqueued_at timestamptz NOT NULL DEFAULT now(),
          started_at timestamptz,
          finished_at timestamptz,
          expires_at timestamptz,
          lease_id uuid,
          storage_key uuid,
          high_water_id bigint NOT NULL,
          error_code text
        );
        CREATE INDEX audit_exports_queue ON audit_exports (status, enqueued_at);
        CREATE INDEX audit_exports_requester ON audit_exports (requester_id, enqueued_at DESC);
        CREATE TABLE audit_checkpoints (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          first_id bigint NOT NULL,
          last_id bigint NOT NULL UNIQUE,
          event_count integer NOT NULL,
          digest text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          retired_at timestamptz
        );
        CREATE TABLE audit_worker_state (
          worker text PRIMARY KEY,
          last_event_id bigint NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE FUNCTION audit_mask_json(value jsonb) RETURNS jsonb
        LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
        BEGIN
          IF jsonb_typeof(value) = 'object' THEN
            RETURN COALESCE((SELECT jsonb_object_agg(key, audit_mask_json(item))
              FROM jsonb_each(value) AS entries(key, item)
              WHERE regexp_replace(lower(key), '[^a-z0-9]', '', 'g') NOT IN
                ('password','passwordhash','currentpassword','newpassword','confirmpassword',
                 'accesstoken','refreshtoken','token','authorization','cookie','sessiontoken',
                 'apikey','apikeysecret','clientsecret','secret','otp','otpcode')), '{}');
          ELSIF jsonb_typeof(value) = 'array' THEN
            RETURN COALESCE((SELECT jsonb_agg(audit_mask_json(item) ORDER BY pos)
              FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item, pos)), '[]');
          END IF;
          RETURN value;
        END $$;
        CREATE FUNCTION audit_mask_row(source_row jsonb, table_name text) RETURNS jsonb
        LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
          SELECT audit_mask_json(CASE WHEN table_name = 'users'
            THEN source_row - ARRAY['password','email','phone_number','profile_image']
            ELSE source_row END)
        $$;

        UPDATE audit_logs SET before_data = audit_mask_row(before_data, resource),
                              after_data = audit_mask_row(after_data, resource),
                              module = CASE
                                WHEN resource IN ('users','user_types','user_roles') THEN 'users'
                                WHEN resource IN ('roles','role_permissions','permissions') THEN 'access'
                                WHEN resource IN ('announcement_floors','announcements') THEN 'announcements'
                                WHEN resource IN ('app_settings','displays') THEN 'settings'
                                ELSE resource END,
                              event_name = resource || '.' || CASE action WHEN 'create' THEN 'created' WHEN 'delete' THEN 'deleted' ELSE 'updated' END,
                              actor_type = CASE WHEN actor_id IS NULL THEN 'system' ELSE 'user' END,
                              source = CASE WHEN request IS NULL THEN 'database' ELSE 'application' END;

        CREATE FUNCTION audit_enrich_entry() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, public, pg_temp AS $$
        DECLARE
          ctx jsonb := NULLIF(current_setting('office_guide.audit_actor', true), '')::jsonb;
          unit record;
        BEGIN
          NEW.schema_version := 2;
          NEW.ingested_at := clock_timestamp();
          NEW.actor_type := COALESCE(NEW.actor_type, CASE WHEN NEW.actor_id IS NOT NULL THEN 'user'
            WHEN ctx ->> 'source' IN ('api','web') THEN 'api' ELSE 'system' END);
          NEW.actor_roles := COALESCE(ARRAY(SELECT jsonb_array_elements_text(ctx -> 'roles')), '{}');
          NEW.source := COALESCE(NEW.source, ctx ->> 'source', 'database');
          NEW.request_id := COALESCE(NEW.request_id, (ctx ->> 'request_id')::uuid);
          NEW.correlation_id := COALESCE(NEW.correlation_id, (ctx ->> 'correlation_id')::uuid);
          NEW.session_id := COALESCE(NEW.session_id, (ctx ->> 'session_id')::uuid);
          NEW.ip_address := COALESCE(NEW.ip_address, (ctx ->> 'ip_address')::inet);
          NEW.user_agent := left(COALESCE(NEW.user_agent, ctx ->> 'user_agent'), 512);

          SELECT organization_id, department_id INTO unit FROM audit_resource_scopes
          WHERE resource = NEW.resource AND record_id = NEW.record_id;
          NEW.organization_id := COALESCE(NEW.organization_id, unit.organization_id);
          NEW.department_id := COALESCE(NEW.department_id, unit.department_id);

          IF NEW.event_name IS NULL THEN
            NEW.module := CASE
              WHEN NEW.resource IN ('users','user_types','user_roles') THEN 'users'
              WHEN NEW.resource IN ('roles','role_permissions','permissions') THEN 'access'
              WHEN NEW.resource IN ('announcement_floors','announcements') THEN 'announcements'
              WHEN NEW.resource IN ('app_settings','displays') THEN 'settings'
              ELSE NEW.resource END;
            NEW.event_name := CASE
              WHEN NEW.resource = 'users' AND 'password' = ANY(NEW.changed_fields) AND NEW.action = 'update'
                THEN CASE WHEN NEW.request LIKE '%/reset-password' THEN 'user.password_reset' ELSE 'user.password_changed' END
              WHEN NEW.resource = 'users' AND NEW.action = 'update' AND 'is_active' = ANY(NEW.changed_fields)
                THEN CASE WHEN NEW.after_data ->> 'is_active' = 'true' THEN 'user.activated' ELSE 'user.deactivated' END
              WHEN NEW.resource = 'user_roles'
                THEN CASE WHEN NEW.action = 'delete' OR NEW.after_data ->> 'is_active' = 'false' THEN 'role.removed' ELSE 'role.assigned' END
              WHEN NEW.resource = 'role_permissions'
                THEN CASE WHEN NEW.action = 'delete' OR NEW.after_data ->> 'is_active' = 'false' THEN 'role.permission_revoked' ELSE 'role.permission_granted' END
              WHEN NEW.resource = 'announcements' AND 'media_url' = ANY(NEW.changed_fields)
                THEN CASE NEW.action WHEN 'create' THEN 'announcement.media_uploaded' WHEN 'delete' THEN 'announcement.media_deleted' ELSE 'announcement.media_replaced' END
              WHEN NEW.resource = 'users' AND 'last_login_at' = ANY(NEW.changed_fields) AND NEW.action = 'update'
                THEN 'user.last_login_updated'
              ELSE (CASE NEW.resource WHEN 'users' THEN 'user' WHEN 'roles' THEN 'role'
                WHEN 'offices' THEN 'office' WHEN 'floors' THEN 'floor' WHEN 'announcements' THEN 'announcement'
                ELSE NEW.resource END) || '.' ||
                (CASE NEW.action WHEN 'create' THEN 'created' WHEN 'delete' THEN 'deleted' ELSE 'updated' END)
            END;
            IF NEW.module = 'access' OR NEW.event_name LIKE 'user.password_%' OR NEW.event_name = 'role.assigned'
               OR NEW.event_name = 'role.removed' THEN
              NEW.category := 'security';
              NEW.severity := 'HIGH';
            ELSIF NEW.module = 'settings' THEN
              NEW.severity := 'WARNING';
            END IF;
          END IF;
          NEW.before_data := audit_mask_row(NEW.before_data, NEW.resource);
          NEW.after_data := audit_mask_row(NEW.after_data, NEW.resource);
          NEW.metadata := audit_mask_json(NEW.metadata);
          RETURN NEW;
        END $$;
        CREATE TRIGGER audit_enrich BEFORE INSERT ON audit_logs
          FOR EACH ROW EXECUTE FUNCTION audit_enrich_entry();

        CREATE FUNCTION audit_append_event(entry jsonb) RETURNS bigint LANGUAGE sql
        SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
          INSERT INTO audit_logs (
            actor_id, actor_name, request, event_name, action, module, resource, record_id,
            record_label, description, category, status, severity, http_status, error_code,
            organization_id, department_id, metadata, dedup_key, changed_fields
          )
          SELECT actor_id, actor_name, request, event_name, action, module, resource, record_id,
            record_label, description, category, status, severity, http_status, error_code,
            organization_id, department_id, metadata, dedup_key, '{}'::text[]
          FROM jsonb_populate_record(NULL::audit_logs, entry)
          ON CONFLICT (dedup_key) DO NOTHING
          RETURNING id
        $$;
        REVOKE EXECUTE ON FUNCTION audit_append_event(jsonb) FROM PUBLIC;

        CREATE FUNCTION audit_guard_history() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, public, pg_temp AS $$
        BEGIN
          IF TG_OP = 'DELETE'
             AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
             AND current_setting('office_guide.audit_retention', true) = 'on' THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'Audit history is append-only';
        END $$;
        CREATE TRIGGER audit_immutable_row BEFORE UPDATE OR DELETE ON audit_logs
          FOR EACH ROW EXECUTE FUNCTION audit_guard_history();
        CREATE TRIGGER audit_immutable_table BEFORE TRUNCATE ON audit_logs
          FOR EACH STATEMENT EXECUTE FUNCTION audit_guard_history();

        CREATE FUNCTION audit_purge_batch(checkpoint_id bigint) RETURNS integer LANGUAGE plpgsql
        SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
        DECLARE
          snapshot audit_checkpoints%ROWTYPE;
          age_limit integer;
          removed integer;
        BEGIN
          SELECT retention_days INTO age_limit FROM audit_policies;
          IF age_limit IS NULL THEN RETURN 0; END IF;
          SELECT * INTO snapshot FROM audit_checkpoints WHERE id = checkpoint_id AND retired_at IS NULL FOR UPDATE;
          IF NOT FOUND THEN RETURN 0; END IF;
          IF EXISTS (SELECT FROM audit_logs WHERE id BETWEEN snapshot.first_id AND snapshot.last_id
            AND occurred_at >= now() - make_interval(days => age_limit)) THEN RETURN 0; END IF;

          PERFORM set_config('office_guide.audit_retention', 'on', true);
          DELETE FROM audit_logs WHERE id BETWEEN snapshot.first_id AND snapshot.last_id;
          GET DIAGNOSTICS removed = ROW_COUNT;
          PERFORM set_config('office_guide.audit_retention', 'off', true);
          IF removed <> snapshot.event_count THEN RAISE EXCEPTION 'Audit batch count mismatch'; END IF;
          UPDATE audit_checkpoints SET retired_at = now() WHERE id = checkpoint_id;
          PERFORM audit_append_event(jsonb_build_object(
            'event_name', 'audit.retention.purged', 'action', 'purge', 'module', 'audit', 'category', 'audit',
            'resource', 'audit_checkpoint', 'record_id', checkpoint_id::text, 'description', 'Expired audit batch purged',
            'status', 'SUCCESS', 'severity', 'HIGH', 'metadata', jsonb_build_object('event_count', removed),
            'dedup_key', 'retention:' || checkpoint_id
          ));
          RETURN removed;
        END $$;
        REVOKE EXECUTE ON FUNCTION audit_purge_batch(bigint) FROM PUBLIC;

        ALTER FUNCTION write_audit_log(text, text, text[], jsonb, jsonb) SECURITY DEFINER;
        ALTER FUNCTION write_audit_log(text, text, text[], jsonb, jsonb) SET search_path = pg_catalog, public, pg_temp;
        REVOKE EXECUTE ON FUNCTION write_audit_log(text, text, text[], jsonb, jsonb) FROM PUBLIC;
        ALTER FUNCTION capture_audit_change() SECURITY DEFINER;
        ALTER FUNCTION capture_audit_change() SET search_path = pg_catalog, public, pg_temp;
      `, { transaction });
      await sequelize.query(`
        INSERT INTO permissions (permission_id, resource, action)
        SELECT gen_random_uuid(), 'audit', action FROM unnest($actions::text[]) AS event_actions(action)
        ON CONFLICT (resource, action) DO NOTHING;
        `, { transaction, bind: { actions } });

      await sequelize.query(`
        INSERT INTO permissions (permission_id, resource, action)
        SELECT gen_random_uuid(), resource, action FROM (VALUES
          ('dashboard','view'), ('floors','manage'), ('offices','manage'), ('appearance','manage'),
          ('users','manage'), ('roles','manage'), ('permissions','manage')
        ) AS defaults(resource, action) ON CONFLICT (resource, action) DO NOTHING;
        INSERT INTO role_permissions (role_permission_id, role_id, permission_id, is_active)
        SELECT gen_random_uuid(), r.role_id, p.permission_id, true
        FROM roles r CROSS JOIN permissions p
        WHERE r.name = 'Super Admin' AND r.is_active AND r.deleted_at IS NULL
          AND (p.resource = 'audit' OR (p.resource, p.action) IN (
            ('dashboard','view'), ('floors','manage'), ('offices','manage'), ('appearance','manage'),
            ('users','manage'), ('roles','manage'), ('permissions','manage')
          ))
          AND NOT EXISTS (
            SELECT FROM role_permissions rp WHERE rp.role_id = r.role_id AND rp.permission_id = p.permission_id
          );
      `, { transaction });
    });
  },

  async down() {
    throw new Error("Audit upgrade is forward-only. Restore a verified pre-upgrade backup to reverse it.");
  },
};
