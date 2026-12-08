const { sequelize, Sequelize } = require("../models");

function getRoles(userId, transaction) {
  return sequelize.query(`
    SELECT r.role_id, r.name,
      COALESCE(jsonb_agg(jsonb_build_object('permission_id', p.permission_id, 'resource', p.resource, 'action', p.action))
        FILTER (WHERE p.permission_id IS NOT NULL), '[]') AS permissions
    FROM roles r
    LEFT JOIN role_permissions rp ON rp.role_id = r.role_id AND rp.is_active
    LEFT JOIN permissions p ON p.permission_id = rp.permission_id AND p.is_active
    WHERE r.is_active AND r.deleted_at IS NULL AND EXISTS (
      SELECT FROM user_roles ur WHERE ur.role_id = r.role_id AND ur.user_id = $userId AND ur.is_active
    )
    GROUP BY r.role_id, r.name ORDER BY r.name
  `, { bind: { userId }, type: Sequelize.QueryTypes.SELECT, transaction });
}

function permissionKeys(roles) {
  return [...new Set(roles.flatMap((role) =>
    role.permissions.map((permission) => `${permission.resource}:${permission.action}`)
  ))];
}

module.exports = { getRoles, permissionKeys };
