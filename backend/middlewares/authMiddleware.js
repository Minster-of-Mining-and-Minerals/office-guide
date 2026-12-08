const jwt = require("jsonwebtoken");
const { User, sequelize, Sequelize } = require("../models");
const { getRoles, permissionKeys } = require("../utils/accessGrants");

const isUuid = (id) => typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

function deny(req, res, code, status, message) {
  req.auditErrorCode = code;
  return res.status(status).json({ success: false, message });
}

const authenticateToken = async (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1];
  if (!token) return deny(req, res, "TOKEN_REQUIRED", 401, "Access token required");

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return deny(req, res, "INVALID_TOKEN", 401, "Invalid or expired token");
  }
  if (!isUuid(decoded?.user_id) || (decoded.jti && !isUuid(decoded.jti))) {
    return deny(req, res, "INVALID_TOKEN", 401, "Invalid or expired token");
  }

  const user = await User.findByPk(decoded.user_id, {
    attributes: ["user_id", "full_name", "email", "is_active", "is_first_logged_in"],
  });
  if (!user?.is_active) return deny(req, res, "ACCOUNT_INACTIVE", 403, "User not found or inactive");

  if (decoded.jti) {
    const [session] = await sequelize.query(`
      SELECT id FROM audit_sessions
      WHERE id = $id AND user_id = $userId AND revoked_at IS NULL AND expires_at > now()
    `, { bind: { id: decoded.jti, userId: user.user_id }, type: Sequelize.QueryTypes.SELECT });
    if (!session) return deny(req, res, "SESSION_REVOKED", 401, "Invalid or expired token");
    req.auditSession = session;
  }

  const roles = await getRoles(user.user_id);
  req.user = {
    ...user.get({ plain: true }),
    roles: roles.map((role) => role.name),
    permissions: permissionKeys(roles),
  };
  next();
};

const checkPermission = (resource, action) => (req, res, next) =>
  req.user?.permissions.includes(`${resource}:${action}`)
    ? next()
    : deny(req, res, "PERMISSION_REQUIRED", 403, "Access denied");

const requireAnyRole = (roleNames) => (req, res, next) =>
  roleNames.some((role) => req.user?.roles.includes(role))
    ? next()
    : deny(req, res, "ROLE_REQUIRED", 403, "Access denied");

const requireRole = (role) => requireAnyRole([role]);

// Identity managers can manage ordinary accounts. Changes that grant a
// privileged role or affect a privileged identity require a Super Admin.
function protectPrivilegedIdentity(kind) {
  return async (req, res, next) => {
    if (req.user.roles.includes("Super Admin")) return next();
    if (kind === "permissions") {
      const [permission] = isUuid(req.params.permission_id) ? await sequelize.query(
        "SELECT resource FROM permissions WHERE permission_id = $id",
        { bind: { id: req.params.permission_id }, type: Sequelize.QueryTypes.SELECT }
      ) : [];
      return permission?.resource === "audit"
        ? deny(req, res, "PRIVILEGED_IDENTITY", 403, "Access denied") : next();
    }

    const submittedRoles = req.body?.role_ids;
    const roleIds = [
      ...(Array.isArray(submittedRoles) ? submittedRoles : []),
      req.body?.role_id, kind === "roles" && req.params.id,
    ].filter(isUuid);
    const userId = kind === "users"
      ? (isUuid(req.params.id) ? req.params.id : req.body?.user_id)
      : null;
    const permissionIds = (Array.isArray(req.body?.permission_ids) ? req.body.permission_ids : []).filter(isUuid);
    const [row] = await sequelize.query(`
      SELECT EXISTS (
        SELECT FROM roles r
        WHERE (r.role_id = ANY($roles::uuid[]) OR EXISTS (
          SELECT FROM user_roles ur WHERE ur.role_id = r.role_id AND ur.user_id = $userId::uuid AND ur.is_active
        )) AND (r.name = 'Super Admin' OR EXISTS (
          SELECT FROM role_permissions rp JOIN permissions p USING (permission_id)
          WHERE rp.role_id = r.role_id AND p.resource = 'audit'
        ))
      ) OR EXISTS (
        SELECT FROM permissions WHERE permission_id = ANY($permissions::uuid[]) AND resource = 'audit'
      ) AS protected
    `, {
      bind: { roles: roleIds, userId: isUuid(userId) ? userId : null, permissions: permissionIds },
      type: Sequelize.QueryTypes.SELECT,
    });
    if (row.protected || (typeof req.body?.name === "string" && req.body.name.trim() === "Super Admin")) {
      return deny(req, res, "PRIVILEGED_IDENTITY", 403, "Access denied");
    }
    next();
  };
}

module.exports = { authenticateToken, checkPermission, requireRole, requireAnyRole, protectPrivilegedIdentity, isUuid };
