import { readFile } from "node:fs/promises";
import path from "node:path";

// Read at request time: the id must be the one of the running build.
export const dynamic = "force-dynamic";

/**
 * The id of the running build. Kiosk screens poll it and reload themselves
 * when it changes (see `useReloadOnNewVersion`). Public, like the kiosk pages.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const id = await readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8");
    return Response.json({ version: id.trim() }, { headers });
  } catch {
    // No build id (e.g. `next dev`): kiosks simply don't reload.
    return Response.json({ version: null }, { headers });
  }
}
