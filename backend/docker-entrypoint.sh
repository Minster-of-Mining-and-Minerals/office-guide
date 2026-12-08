#!/bin/sh
# docker-entrypoint.sh — Minister Of Mines Office Guide backend
set -e

echo "⏳ Running database migrations..."
run_database_admin() {
  if [ -n "${DB_MIGRATION_USERNAME:-}" ]; then
    DB_USERNAME="$DB_MIGRATION_USERNAME" DB_PASSWORD="${DB_MIGRATION_PASSWORD:-}" npx sequelize-cli "$@"
  else
    npx sequelize-cli "$@"
  fi
}
if [ "${RUN_DB_MIGRATIONS:-true}" = "true" ]; then
  run_database_admin db:migrate
fi

if [ "$RUN_DB_SEEDERS" = "true" ]; then
  # Seeders run on every start. They are all NON-DESTRUCTIVE (insert only
  # what is missing, never delete), so existing admin edits are preserved
  # while a fresh database still gets floors, offices, roles and an admin.
  echo "🌱 Running database seeders..."
  if run_database_admin db:seed:all; then
    echo "✅ Database seeders applied successfully."
  else
    echo "⚠️ Seeder warning: db:seed:all exited with non-zero status"
  fi
fi

echo "✅ Starting backend server..."
exec "$@"