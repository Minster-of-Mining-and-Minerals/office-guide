"use strict";

/**
 * Provision the standard roles and the configured first administrator.
 * Existing users and role assignments are preserved.
 */

const { v4: uuidv4 } = require("uuid");
const bcrypt = require("bcrypt");

/** Human-readable role definitions, resolved to permission IDs at run time. */
const ROLE_DEFINITIONS = [
  {
    name: "Super Admin",
    description:
      "Unrestricted access. Can manage every resource including users, roles, and permissions.",
    permissionKeys: [
      "dashboard:view",
      "floors:manage",
      "offices:manage",
      "appearance:manage",
      "users:manage",
      "roles:manage",
      "permissions:manage",
      "audit:view", "audit:view_all", "audit:view_security", "audit:view_sensitive",
      "audit:export", "audit:manage_alerts", "audit:manage_retention",
    ],
  },
  {
    name: "Content Editor",
    description:
      "Maintains the office guide content — floors and offices — but cannot alter theming, users, or permissions.",
    permissionKeys: ["dashboard:view", "floors:manage", "offices:manage"],
  },
  {
    name: "Appearance Manager",
    description:
      "Owns the public theme (colors, presets, live preview). Read-only elsewhere.",
    permissionKeys: ["dashboard:view", "appearance:manage"],
  },
  {
    name: "User Manager",
    description:
      "Runs the identity module — creates users, assigns roles, and edits the permission catalog.",
    permissionKeys: [
      "dashboard:view",
      "users:manage",
      "roles:manage",
      "permissions:manage",
    ],
  },
];

const ADMIN_USER = {
  full_name: "System Administrator",
  roleName: "Super Admin",
  userTypeName: "Admin",
};

module.exports = {
  async up(queryInterface) {
    const now = new Date();

    // ── 1. Resolve permission keys → permission_id ──
    const [permissionRows] = await queryInterface.sequelize.query(
      `SELECT permission_id, resource, action FROM permissions`
    );
    const permissionIdByKey = new Map(
      permissionRows.map((p) => [`${p.resource}:${p.action}`, p.permission_id])
    );

    // Fail loudly if the required permissions aren't seeded yet — better
    // than silently creating a Super Admin with no permissions.
    const requiredKeys = new Set(
      ROLE_DEFINITIONS.flatMap((r) => r.permissionKeys)
    );
    const missing = [...requiredKeys].filter((k) => !permissionIdByKey.has(k));
    if (missing.length) {
      throw new Error(
        `Cannot seed roles: missing permissions in DB → ${missing.join(", ")}. ` +
          `Run the permissions seeder first (20260716200000-clean-permissions-office-guide.js).`
      );
    }

    // ── 2. Resolve Admin user_type ──
    const [userTypeRows] = await queryInterface.sequelize.query(
      `SELECT user_type_id FROM user_types WHERE name = :n LIMIT 1`,
      { replacements: { n: ADMIN_USER.userTypeName } }
    );
    const adminUserTypeId = userTypeRows?.[0]?.user_type_id;
    if (!adminUserTypeId) {
      throw new Error(
        `Cannot seed admin: user_type '${ADMIN_USER.userTypeName}' does not exist. ` +
          `Run the user-types seeder first (20260716220000-clean-user-types.js).`
      );
    }

    // ── 3. Ensure each role exists (never overwrite existing ones) ──
    const roleIdByName = new Map();
    for (const def of ROLE_DEFINITIONS) {
      const [inserted] = await queryInterface.sequelize.query(
        `INSERT INTO roles (role_id, name, description, is_active, created_at, updated_at, deleted_at)
         VALUES (:id, :name, :description, true, :now, :now, NULL)
         ON CONFLICT (name) DO NOTHING
         RETURNING role_id`,
        { replacements: { id: uuidv4(), name: def.name, description: def.description, now } }
      );

      if (inserted.length) {
        // Brand-new role → attach its default permissions.
        const roleId = inserted[0].role_id;
        await queryInterface.bulkInsert(
          "role_permissions",
          def.permissionKeys.map((key) => ({
            role_permission_id: uuidv4(),
            role_id: roleId,
            permission_id: permissionIdByKey.get(key),
            is_active: true,
            created_at: now,
            updated_at: now,
          }))
        );
        roleIdByName.set(def.name, roleId);
      } else {
        const [rows] = await queryInterface.sequelize.query(
          `SELECT role_id FROM roles WHERE name = :name LIMIT 1`,
          { replacements: { name: def.name } }
        );
        roleIdByName.set(def.name, rows[0].role_id);
      }
    }

    // ── 4. Create the default admin ONLY on an empty users table ──
    const [[{ n: userCount }]] = await queryInterface.sequelize.query(
      `SELECT COUNT(*)::int AS n FROM users`
    );
    if (userCount > 0) {
      console.log("Admin seed: users already exist, leaving them untouched.");
      return;
    }

    if (!process.env.BOOTSTRAP_ADMIN_EMAIL || (process.env.BOOTSTRAP_ADMIN_PASSWORD || "").length < 12) {
      console.log("Admin seed skipped until bootstrap credentials are configured.");
      return;
    }
    const passwordHash = await bcrypt.hash(process.env.BOOTSTRAP_ADMIN_PASSWORD, 10);
    const adminUserId = uuidv4();
    await queryInterface.bulkInsert("users", [
      {
        user_id: adminUserId,
        full_name: ADMIN_USER.full_name,
        email: process.env.BOOTSTRAP_ADMIN_EMAIL,
        password: passwordHash,
        phone_number: null,
        profile_image: null,
        is_first_logged_in: true,
        last_login_at: null,
        password_changed_at: now,
        is_active: true,
        user_type_id: adminUserTypeId,
        created_at: now,
        updated_at: now,
      },
    ]);

    await queryInterface.bulkInsert("user_roles", [
      {
        user_role_id: uuidv4(),
        user_id: adminUserId,
        role_id: roleIdByName.get(ADMIN_USER.roleName),
        assigned_by: null,
        assigned_at: now,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ]);
    console.log("Admin seed: configured administrator created.");
  },

  async down(queryInterface) {
    // Reversal is best-effort: just wipe. CASCADE handles the joins.
    await queryInterface.sequelize.query(
      `TRUNCATE TABLE user_roles, users, role_permissions, roles RESTART IDENTITY CASCADE`
    );
  },
};
