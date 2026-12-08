"use strict";

const tables = {
  users: ["user_id"],
  user_types: ["user_type_id"],
  roles: ["role_id"],
  permissions: ["permission_id"],
  user_roles: ["user_role_id"],
  role_permissions: ["role_permission_id"],
  floors: ["floor_id"],
  offices: ["office_id"],
  displays: ["display_id"],
  announcements: ["announcement_id"],
  announcement_floors: ["announcement_id", "floor_id"],
  app_settings: ["key"],
};

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        CREATE TABLE audit_logs (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          actor_id uuid,
          actor_name text,
          request text,
          action text NOT NULL,
          resource text NOT NULL,
          record_id text NOT NULL,
          record_label text,
          changed_fields text[] NOT NULL,
          before_data jsonb,
          after_data jsonb
        );

        CREATE FUNCTION write_audit_log(
          resource_name text, operation text, key_columns text[],
          previous_row jsonb, next_row jsonb
        ) RETURNS void LANGUAGE plpgsql AS $$
        DECLARE
          actor jsonb := NULLIF(current_setting('office_guide.audit_actor', true), '')::jsonb;
          record_data jsonb := COALESCE(next_row, previous_row);
          audit_action text := CASE operation
            WHEN 'INSERT' THEN 'create'
            WHEN 'DELETE' THEN 'delete'
            ELSE 'update'
          END;
          fields text[];
          record_key text;
        BEGIN
          SELECT ARRAY(
            SELECT field
            FROM jsonb_object_keys(COALESCE(previous_row, '{}') || COALESCE(next_row, '{}')) AS keys(field)
            WHERE (previous_row -> field) IS DISTINCT FROM (next_row -> field)
            ORDER BY field
          ) INTO fields;

          IF cardinality(fields) = 0 THEN
            RETURN;
          END IF;

          IF operation = 'UPDATE'
            AND previous_row ->> 'deleted_at' IS NULL
            AND next_row ->> 'deleted_at' IS NOT NULL THEN
            audit_action := 'delete';
          END IF;

          SELECT string_agg(record_data ->> column_name, ' / ' ORDER BY position)
            INTO record_key
            FROM unnest(key_columns) WITH ORDINALITY AS keys(column_name, position);

          -- Keep the fact that a credential changed without retaining its value.
          INSERT INTO audit_logs (
            actor_id, actor_name, request, action, resource, record_id,
            record_label, changed_fields, before_data, after_data
          ) VALUES (
            (actor ->> 'id')::uuid, actor ->> 'name', actor ->> 'request',
            audit_action, resource_name, record_key,
            COALESCE(record_data ->> 'full_name', record_data ->> 'title', record_data ->> 'name'),
            fields, previous_row - 'password', next_row - 'password'
          );
        END;
        $$;

        CREATE FUNCTION capture_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
          record_data jsonb;
        BEGIN
          IF TG_OP = 'TRUNCATE' THEN
            FOR record_data IN EXECUTE format('SELECT to_jsonb(row_data) FROM %I.%I AS row_data', TG_TABLE_SCHEMA, TG_TABLE_NAME)
            LOOP
              PERFORM write_audit_log(TG_TABLE_NAME, 'DELETE', TG_ARGV, record_data, NULL);
            END LOOP;
          ELSE
            PERFORM write_audit_log(
              TG_TABLE_NAME, TG_OP, TG_ARGV,
              CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
              CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END
            );
          END IF;
          RETURN NULL;
        END;
        $$;
      `, { transaction });

      for (const [table, keys] of Object.entries(tables)) {
        const args = keys.map((key) => sequelize.escape(key)).join(", ");
        await sequelize.query(`
          CREATE TRIGGER audit_row_change
          AFTER INSERT OR UPDATE OR DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION capture_audit_change(${args});

          CREATE TRIGGER audit_truncate
          BEFORE TRUNCATE ON "${table}"
          FOR EACH STATEMENT EXECUTE FUNCTION capture_audit_change(${args});
        `, { transaction });
      }
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      for (const table of Object.keys(tables)) {
        await sequelize.query(`
          DROP TRIGGER audit_row_change ON "${table}";
          DROP TRIGGER audit_truncate ON "${table}";
        `, { transaction });
      }
      await sequelize.query(`
        DROP FUNCTION capture_audit_change();
        DROP FUNCTION write_audit_log(text, text, text[], jsonb, jsonb);
        DROP TABLE audit_logs;
      `, { transaction });
    });
  },
};
