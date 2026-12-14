"use client";

import { useEffect } from "react";

const CHECK_EVERY_MS = 60_000;

/**
 * Reload the page when a new version of the app has been deployed. Kiosk
 * screens stay open for weeks and would otherwise keep running old code.
 *
 * Only a successful answer with a different id triggers a reload, so a
 * screen never reloads into an error page while the server is down.
 */
export function useReloadOnNewVersion() {
  useEffect(() => {
    let loadedVersion: string | null = null;
    let stopped = false;

    const check = async () => {
      try {
        const res = await fetch("/kiosk-version", { cache: "no-store" });
        if (!res.ok) return;
        const { version } = (await res.json()) as { version: string | null };
        if (stopped || !version) return;
        if (loadedVersion === null) loadedVersion = version;
        else if (version !== loadedVersion) window.location.reload();
      } catch {
        // Offline or restarting: try again next time.
      }
    };

    void check();
    const id = setInterval(check, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, []);
}
