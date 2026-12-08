"use strict";
const { v4: uuidv4 } = require("uuid");

// Ensure the standard permissions exist without overwriting custom grants.
const CURATED_PERMISSIONS = [
  { resource: "dashboard", action: "view" },
  { resource: "floors", action: "manage" },
  { resource: "offices", action: "manage" },
  { resource: "appearance", action: "manage" },
  { resource: "users", action: "manage" },
  { resource: "roles", action: "manage" },
  { resource: "permissions", action: "manage" },
];

module.exports = {
  // NON-DESTRUCTIVE: runs on every container start, so it only inserts
  // permissions that are missing and never deletes existing rows.
  async up(queryInterface) {
    const now = new Date();
    for (const p of CURATED_PERMISSIONS) {
      await queryInterface.sequelize.query(
        `INSERT INTO permissions (permission_id, resource, action, is_active, created_at, updated_at)
         VALUES (:id, :resource, :action, true, :now, :now)
         ON CONFLICT (resource, action) DO NOTHING`,
        { replacements: { id: uuidv4(), resource: p.resource, action: p.action, now } }
      );
    }
  },

  async down(queryInterface, Sequelize) {
    // Only remove the curated set on rollback — anything an operator added
    // manually stays put.
    await queryInterface.bulkDelete("permissions", { [Sequelize.Op.or]: CURATED_PERMISSIONS });
  },
};
