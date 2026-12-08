"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { useGetOfficeGuideQuery } from "@/redux/api/signageApi";
import styles from "./auth.module.css";

export { styles as authStyles };

/** Slow gold particles rising behind the page. Static when reduced motion is on. */
function GoldDust() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = window.devicePixelRatio || 1;
    const particles = Array.from({ length: 80 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.8 + 0.4,
      v: Math.random() * 0.00035 + 0.0001,
      a: Math.random() * 0.6 + 0.2,
    }));
    let raf = 0;
    const resize = () => {
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        if (!still) {
          p.y -= p.v;
          if (p.y < -0.02) {
            p.y = 1.02;
            p.x = Math.random();
          }
        }
        ctx.beginPath();
        ctx.arc(p.x * canvas.width, p.y * canvas.height, p.r * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(245,197,24,${p.a * (0.35 + 0.65 * p.y)})`;
        ctx.fill();
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    resize();
    draw();
    const onResize = () => {
      resize();
      if (still) draw();
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, []);
  return <canvas ref={ref} className={styles.dust} aria-hidden="true" />;
}

/** Small logo + ministry names, shown above the right side on narrow screens. */
export function AuthBrandMini() {
  return (
    <div className={styles.brandMini}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-only.png" alt="" />
      <div>
        <span className={styles.orgName}>Ministry of Mines</span>
        <span className={styles.orgAm} lang="am">የማዕድን ሚኒስቴር</span>
      </div>
    </div>
  );
}

/**
 * Shared frame for the sign-in pages: gold-horizon background, the left
 * "Every floor, one place to manage it." side with live figures, a back
 * link and the footer. One screen, never scrolls (see auth.module.css).
 * `children` is the right side.
 */
export function AuthShell({
  backHref,
  backLabel,
  children,
}: {
  backHref: string;
  backLabel: string;
  children: ReactNode;
}) {
  // Live figures (public office-guide data, the same the floor screens use).
  const { data: guide } = useGetOfficeGuideQuery();
  const floorCount = guide?.floors?.length;
  const officeCount = guide?.floors?.reduce((n, f) => n + (f.offices?.length ?? 0), 0);

  return (
    <div className={styles.page}>
      <GoldDust />

      <Link href={backHref} className={styles.back}>
        <ArrowLeftIcon size={15} aria-hidden="true" />
        {backLabel}
      </Link>

      <div className={styles.inner}>
        <section className={styles.hero} aria-label="About the office guide">
          <div className={styles.logoRow}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-only.png" alt="Ministry of Mines logo" className={styles.logo} />
            <div>
              <span className={styles.orgName}>Ministry of Mines</span>
              <span className={styles.orgAm} lang="am">የማዕድን ሚኒስቴር</span>
            </div>
          </div>
          <h2 className={styles.heading}>
            Every floor,
            <br />
            <em>one place</em>
            <br />
            to manage it.
          </h2>
          <p className={styles.lede}>
            Offices, announcements and what each floor screen shows, all from
            the admin panel.
          </p>
          <ul className={styles.stats}>
            <li>
              <span className={styles.statValue}>{floorCount ?? "–"}</span>
              <span className={styles.statLabel}>{floorCount === 1 ? "Floor" : "Floors"}</span>
            </li>
            <li>
              <span className={styles.statValue}>{officeCount ?? "–"}</span>
              <span className={styles.statLabel}>{officeCount === 1 ? "Office" : "Offices"}</span>
            </li>
            <li>
              <span className={styles.statValue}>Live</span>
              <span className={styles.statLabel}>Updates</span>
            </li>
          </ul>
        </section>

        {children}
      </div>

      <div className={styles.foot}>© {new Date().getFullYear()} Ministry of Mines · Office Guide</div>
    </div>
  );
}
