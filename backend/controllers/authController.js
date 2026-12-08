const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("node:crypto");
const { User, sequelize, Sequelize } = require("../models");
const { getRoles } = require("../utils/accessGrants");
const { withAuditTransaction } = require("../utils/auditTransaction");
const { writeAuditEvent } = require("../utils/auditService");

function authEvent(name, action, actor, extra = {}) {
  return { name, action, actor, category: "security", module: "authentication", resource: "users", ...extra };
}

async function login(req, res) {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "").trim();
  if (!email || !password) return res.status(400).json({ message: "Email and password are required" });

  const user = await User.findOne({ where: { email } });
  if (!user || !await bcrypt.compare(password, user.password)) {
    req.auditErrorCode = "INVALID_CREDENTIALS";
    return res.status(401).json({ message: "Invalid email or password" });
  }
  if (!user.is_active) {
    req.auditErrorCode = "ACCOUNT_INACTIVE";
    return res.status(403).json({ message: "User is inactive" });
  }

  const roles = await getRoles(user.user_id);
  const id = randomUUID();
  const token = jwt.sign(
    { user_id: user.user_id, email: user.email },
    process.env.JWT_SECRET,
    { jwtid: id, expiresIn: process.env.JWT_EXPIRES_IN || "7d", algorithm: "HS256" }
  );
  req.auditSession = { id };
  const actor = { user_id: user.user_id, full_name: user.full_name, roles };
  await withAuditTransaction(req, async (transaction) => {
    await sequelize.query("INSERT INTO audit_sessions (id, user_id, expires_at) VALUES ($id, $user, $expires)", {
      bind: { id, user: user.user_id, expires: new Date(jwt.decode(token).exp * 1000) },
      transaction,
    });
    await user.update({ last_login_at: new Date() }, { transaction });
    await writeAuditEvent(req, authEvent("auth.login.success", "login", actor, {
      description: "Signed in", httpStatus: 200,
    }), transaction);
  }, actor);

  return res.status(200).json({
    success: true,
    message: "Login successful",
    token,
    data: {
      user: {
        user_id: user.user_id, full_name: user.full_name, email: user.email,
        phone_number: user.phone_number, profile_image: user.profile_image,
        is_first_logged_in: user.is_first_logged_in,
      },
      roles,
    },
  });
}

async function logout(req, res) {
  await withAuditTransaction(req, async (transaction) => {
    if (req.auditSession) {
      const [revoked] = await sequelize.query(`
        UPDATE audit_sessions SET revoked_at = now()
        WHERE id = $id AND revoked_at IS NULL RETURNING id
      `, { bind: { id: req.auditSession.id }, type: Sequelize.QueryTypes.SELECT, transaction });
      if (revoked) await writeAuditEvent(req, authEvent("auth.session_revoked", "revoke", req.user, {
        description: "Session revoked on sign-out",
      }), transaction);
    }
    await writeAuditEvent(req, authEvent("auth.logout", "logout", req.user, {
      description: "Signed out", httpStatus: 200,
    }), transaction);
  });
  res.json({ success: true, message: "Logout successful" });
}

module.exports = { login, logout };
