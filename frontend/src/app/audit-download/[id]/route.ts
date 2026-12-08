import { auditOriginHeaders } from "@/lib/auditOrigin";
import { auth } from "@/auth";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return new Response("Export unavailable", { status: 404 });
  const session = await auth();
  if (!session?.accessToken) return new Response("Authentication required", { status: 401 });
  const api = process.env.INTERNAL_API_URL ||
    (process.env.NEXT_PUBLIC_BASE_URL?.startsWith("http")
      ? process.env.NEXT_PUBLIC_BASE_URL : "http://backend:4001/api");
  const response = await fetch(`${api}/audit-logs/exports/${id}/download`, {
    headers: { Authorization: `Bearer ${session.accessToken}`, ...auditOriginHeaders(request.headers) },
    cache: "no-store",
  });
  if (!response.ok) return new Response("Export unavailable", { status: response.status });
  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  for (const name of ["Content-Type", "Content-Disposition", "Content-Length"]) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(response.body, { headers });
}
