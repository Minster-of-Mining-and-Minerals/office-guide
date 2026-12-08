const { checkPermission, protectPrivilegedIdentity } = require("./authMiddleware");

const writeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const authorizeWrites = (resource) => (req, res, next) => writeMethods.has(req.method)
  ? checkPermission(resource, "manage")(req, res, next)
  : next();

const protectIdentityWrite = (resource) => [
  checkPermission(resource, "manage"), protectPrivilegedIdentity(resource),
];

function limitAuditRequests({ max, windowSeconds }) {
  const buckets = new Map();
  let expires = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= expires) {
      buckets.clear();
      expires = now + windowSeconds * 1000;
    }
    const key = req.user?.user_id || req.audit?.ip_address || "unknown";
    if (!buckets.has(key) && buckets.size >= 10000) {
      return res.status(429).json({ success: false, message: "Request limit reached" });
    }
    const count = (buckets.get(key) || 0) + 1;
    buckets.set(key, count);
    if (count <= max) return next();
    res.set("Retry-After", String(Math.ceil((expires - now) / 1000)));
    req.auditErrorCode = "RATE_LIMIT";
    return res.status(429).json({ success: false, message: "Request limit reached" });
  };
}

module.exports = { authorizeWrites, protectIdentityWrite, limitAuditRequests };
