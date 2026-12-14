"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { io, type Socket } from "socket.io-client";
import { Loader2Icon } from "lucide-react";

import { OfficeGuideView } from "@/components/signage/OfficeGuideView";
import { AnnouncementCarousel } from "@/components/signage/AnnouncementCarousel";
import { useReloadOnNewVersion } from "@/components/signage/useReloadOnNewVersion";
import { useGetPublicDisplayModeQuery } from "@/redux/api/displayModeApi";
import { useGetPublicAnnouncementsQuery } from "@/redux/api/announcementApi";
import { useGetAllFloorsQuery } from "@/redux/api/floorApi";
import { baseApi } from "@/redux/baseApi";
import type { Floor } from "@/redux/types/signage";

export function PublicKiosk({ initialFloor }: { initialFloor?: number }) {
  const dispatch = useDispatch();
  useReloadOnNewVersion();
  const { data: floorsData, isLoading: isLoadingFloors } = useGetAllFloorsQuery();
  const floorId = useMemo(() => {
    if (initialFloor === undefined || !floorsData) return undefined;
    const floors = floorsData;
    const f = floors.find((f) => f.floor_number === initialFloor);
    return f?.floor_id;
  }, [initialFloor, floorsData]);

  const { data: displayMode, isLoading: isDisplayModeLoading } = useGetPublicDisplayModeQuery(
    floorId ? { floor_id: floorId } : undefined,
    {
      skip: initialFloor !== undefined && floorId === undefined,
      pollingInterval: 60_000,
      refetchOnMountOrArgChange: true,
    }
  );
  
  const isLoading = isLoadingFloors || isDisplayModeLoading;

  const socketRef = useRef<Socket | null>(null);
  useEffect(() => {
    const base = process.env.NEXT_PUBLIC_BASE_URL ?? "";
    const origin = base.replace(/\/api\/?$/, "") || undefined;
    const socket = io(origin, {
      transports: ["websocket", "polling"],
      path: "/socket.io",
    });
    socketRef.current = socket;
    const onUpdate = () => {
      dispatch(
        baseApi.util.invalidateTags([
          "DisplayMode",
          "Theme",
          { type: "Announcements", id: "PUBLIC" },
          { type: "Floors", id: "PUBLIC_GUIDE" },
        ])
      );
    };
    socket.on("signage:content:updated", onUpdate);
    return () => {
      socket.off("signage:content:updated", onUpdate);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [dispatch]);

  if (isLoading || !displayMode) {
    return (
      <div className="w-screen h-screen flex items-center justify-center bg-[var(--kiosk-page-bg,#0F172A)] text-white">
        <Loader2Icon className="h-10 w-10 animate-spin text-golden-classic" />
      </div>
    );
  }

  if (displayMode.mode === "announcements_only") {
    return (
      <AnnouncementsOnly
        fallbackToGuide={displayMode.fallback_to_guide !== false}
        initialFloor={initialFloor}
        floorId={floorId}
      />
    );
  }

  if (displayMode.mode === "both") {
    return (
      <BothModeSwitcher
        rotationSeconds={Math.max(5, displayMode.rotation_seconds ?? 60)}
        fallbackToGuide={displayMode.fallback_to_guide !== false}
        initialFloor={initialFloor}
        floorId={floorId}
      />
    );
  }

  return <OfficeGuideView initialFloor={initialFloor} />;
}

/**
 * "Announcements" only. When the floor has nothing to play and
 * fallbackToGuide is on, show the office guide instead of the empty
 * "No announcements" screen. "Nothing to play" includes a list that is still
 * loading or failed to load. Switch back as soon as one is available
 * (live updates + the one-minute re-check keep the list fresh).
 */
function AnnouncementsOnly({
  fallbackToGuide,
  initialFloor,
  floorId,
}: {
  fallbackToGuide: boolean;
  initialFloor?: number;
  floorId?: string;
}) {
  // Same query (and cache) as the carousel, so this adds no extra requests.
  const { data: annData } = useGetPublicAnnouncementsQuery(
    floorId ? { floor_id: floorId } : undefined,
    { pollingInterval: 60_000, refetchOnMountOrArgChange: true }
  );
  const playableCount = (annData?.announcements ?? []).filter(
    (a) => a.media_url && a.media_type
  ).length;
  if (fallbackToGuide && playableCount === 0) {
    return <OfficeGuideView initialFloor={initialFloor} />;
  }
  return <AnnouncementCarousel floorId={floorId} />;
}

/**
 * "Both, alternating": office guide for `rotationSeconds`, then one pass of
 * the announcement carousel, then back to the guide.
 *
 * When the floor has nothing to play (empty, still loading or failed to load):
 *   - fallbackToGuide (default): stay on the office guide and check again
 *     each time the guide timer ends, so new announcements start by themselves.
 *   - otherwise: show the carousel's "No announcements" screen for one
 *     rotation, then return to the guide (it used to get stuck there).
 */
function BothModeSwitcher({
  rotationSeconds,
  fallbackToGuide,
  initialFloor,
  floorId,
}: {
  rotationSeconds: number;
  fallbackToGuide: boolean;
  initialFloor?: number;
  floorId?: string;
}) {
  const [showing, setShowing] = useState<"guide" | "announcements">("guide");
  // Bumped to restart the guide timer when we decide to stay on the guide.
  const [guideRound, setGuideRound] = useState(0);
  const guideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Same query (and cache) as the carousel, so this adds no extra requests.
  const { data: annData } = useGetPublicAnnouncementsQuery(
    floorId ? { floor_id: floorId } : undefined,
    { pollingInterval: 60_000, refetchOnMountOrArgChange: true }
  );
  const playableCount = (annData?.announcements ?? []).filter(
    (a) => a.media_url && a.media_type
  ).length;
  const playableRef = useRef(playableCount);
  playableRef.current = playableCount;

  useEffect(() => {
    if (showing !== "guide") return;
    if (guideTimerRef.current) clearTimeout(guideTimerRef.current);
    guideTimerRef.current = setTimeout(() => {
      if (fallbackToGuide && playableRef.current === 0) {
        setGuideRound((n) => n + 1); // nothing to play: stay on the guide
      } else {
        setShowing("announcements");
      }
    }, rotationSeconds * 1000);
    return () => {
      if (guideTimerRef.current) {
        clearTimeout(guideTimerRef.current);
        guideTimerRef.current = null;
      }
    };
  }, [showing, rotationSeconds, fallbackToGuide, guideRound]);

  // On the carousel with nothing to play (e.g. the last one just ended).
  useEffect(() => {
    if (showing !== "announcements" || playableCount > 0) return;
    if (fallbackToGuide) {
      setShowing("guide");
      return;
    }
    const t = setTimeout(() => setShowing("guide"), rotationSeconds * 1000);
    return () => clearTimeout(t);
  }, [showing, playableCount, fallbackToGuide, rotationSeconds]);

  const handleCycleComplete = useCallback(() => {
    setShowing("guide");
  }, []);

  // Checked here too, so the empty screen never flashes before the effect runs.
  const stayOnGuide = fallbackToGuide && playableCount === 0;
  if (showing === "announcements" && !stayOnGuide) {
    return <AnnouncementCarousel onCycleComplete={handleCycleComplete} floorId={floorId} />;
  }
  return <OfficeGuideView initialFloor={initialFloor} />;
}
