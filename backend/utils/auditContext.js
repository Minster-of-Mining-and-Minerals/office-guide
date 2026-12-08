const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");
const { isIP } = require("node:net");

const clean = (value, limit = 512) =>
  typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, limit) : undefined;

function signOrigin(origin, secret) {
  return createHmac("sha256", secret).update(origin).digest("hex");
}

function forwardedOrigin(req) {
  const secret = process.env.AUDIT_ORIGIN_SECRET;
  const payload = req.get("x-office-origin");
  const signature = req.get("x-office-origin-signature");
  if (!secret || !payload || payload.length > 1500 || !/^[a-f0-9]{64}$/.test(signature || "")) return;
  if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(signOrigin(payload, secret), "hex"))) return;
  try {
    const origin = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (Number.isFinite(origin.time) && Math.abs(Date.now() - origin.time) < 30000) return origin;
  } catch {
    // Malformed signed origin.
  }
}

function attachAuditContext(req, res, next) {
  const origin = forwardedOrigin(req);
  const proxyIps = (process.env.AUDIT_TRUSTED_PROXY_IPS || "").split(",").map((ip) => ip.trim());
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, "");
  const trustedProxy = proxyIps.includes(peer);
  const candidate = origin?.ip || (trustedProxy && req.get("x-real-ip")) || peer;
  req.audit = {
    request_id: randomUUID(),
    ip_address: isIP(candidate || "") ? candidate : null,
    user_agent: clean(origin?.agent || req.get("user-agent")),
    source: origin ? "web" : "api",
  };
  res.set("X-Request-ID", req.audit.request_id);
  next();
}

function auditActor(req, actor = req.user) {
  const endpoint = req.route?.path;
  const prefix = req.baseUrl || req.auditMount;
  const requestId = req.audit?.request_id || randomUUID();
  return {
    ...req.audit,
    request_id: requestId,
    correlation_id: requestId,
    id: actor?.user_id,
    name: actor?.full_name,
    roles: actor?.roles?.map((role) => typeof role === "string" ? role : role.name),
    session_id: req.auditSession?.id,
    request: `${req.method} ${clean(endpoint ? (prefix || "") + endpoint : req.auditRoute || prefix, 240) || "/api"}`,
  };
}

module.exports = { attachAuditContext, auditActor, clean, signOrigin };
