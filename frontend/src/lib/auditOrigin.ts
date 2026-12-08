import { createHmac } from "node:crypto";

export function auditOriginHeaders(headers: Headers): Record<string, string> {
  const secret = process.env.AUDIT_ORIGIN_SECRET;
  if (!secret) return {};
  const origin = Buffer.from(JSON.stringify({
    ip: headers.get("x-real-ip"),
    agent: headers.get("user-agent")?.slice(0, 512),
    time: Date.now(),
  })).toString("base64url");
  return {
    "x-office-origin": origin,
    "x-office-origin-signature": createHmac("sha256", secret).update(origin).digest("hex"),
  };
}
