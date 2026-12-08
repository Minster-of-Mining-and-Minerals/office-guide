"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { AlertCircleIcon, ArrowLeftIcon, EyeIcon, EyeOffIcon, Loader2Icon } from "lucide-react";

import { useGetOfficeGuideQuery } from "@/redux/api/signageApi";
import styles from "./login.module.css";

/**
 * Only trust `callbackUrl` values that stay on-site AND don't loop
 * back to the auth flow. Prevents open-redirect bugs like
 * `/login?callbackUrl=https://evil.example`.
 */
function safeCallback(raw: string | null): string {
  if (!raw) return "/dashboard";
  if (!raw.startsWith("/")) return "/dashboard";
  if (raw.startsWith("//")) return "/dashboard";
  if (raw.startsWith("/login")) return "/dashboard";
  return raw;
}

/** Where users with a temporary password set their own (see the private layout). */
const FIRST_LOGIN_PATH = "/profile";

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

export default function ExternalLogin() {
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status, update } = useSession();

  // Live figures for the left side (public office-guide data).
  const { data: guide } = useGetOfficeGuideQuery();
  const floorCount = guide?.floors?.length;
  const officeCount = guide?.floors?.reduce((n, f) => n + (f.offices?.length ?? 0), 0);

  const callbackUrl = useMemo(
    () => safeCallback(searchParams.get("callbackUrl")),
    [searchParams]
  );

  const [formData, setFormData] = useState({ email: "", password: "" });

  // Already logged in? Skip the form and jump straight through.
  useEffect(() => {
    if (status !== "authenticated") return;
    if (session?.user?.is_first_logged_in) {
      router.replace(FIRST_LOGIN_PATH);
    } else {
      router.replace(callbackUrl);
    }
  }, [status, session, callbackUrl, router]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setAuthError("");
    try {
      const res = await signIn("credentials", {
        redirect: false,
        email: formData.email.trim(),
        password: formData.password,
      });

      if (res?.error) {
        if (res.error === "inactive_user" || (res as any).code === "inactive_user") {
          setAuthError("Your account is inactive. Please contact an administrator.");
        } else {
          setAuthError("The email or password is incorrect. Check them and try again.");
        }
        setIsLoading(false);
        return;
      }

      if (res?.ok) {
        const fresh = (await update()) as any;
        if (fresh?.user?.is_first_logged_in) {
          router.replace(FIRST_LOGIN_PATH);
        } else {
          router.replace(callbackUrl);
        }
        return;
      }
      setAuthError("The email or password is incorrect. Check them and try again.");
    } catch (err: any) {
      console.error("Login submission error:", err);
      setAuthError("Could not sign in right now. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const wrongCredentials = authError.startsWith("The email or password");

  return (
    <div className={styles.page}>
      <GoldDust />

      <Link href="/" className={styles.back}>
        <ArrowLeftIcon size={15} aria-hidden="true" />
        Back to the office guide
      </Link>

      <div className={styles.inner}>
        {/* ── Left: ministry + live figures (hidden on small screens) ── */}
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

        {/* ── Right: sign-in form ── */}
        <form onSubmit={onSubmit} className={styles.form} noValidate>
          <div className={styles.brandMini}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-only.png" alt="" />
            <div>
              <span className={styles.orgName}>Ministry of Mines</span>
              <span className={styles.orgAm} lang="am">የማዕድን ሚኒስቴር</span>
            </div>
          </div>

          <div>
            <div className={styles.eyebrow}>Welcome back</div>
            <h1 className={styles.title}>Sign in</h1>
            <p className={styles.sub}>Digital signage admin panel</p>
          </div>

          {authError && (
            <div className={styles.alert} role="alert">
              <AlertCircleIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor="login-email" className={styles.label}>Email</label>
            <div className={styles.inputWrap}>
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                placeholder="name@mom.gov.et"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className={`${styles.input} ${wrongCredentials ? styles.inputError : ""}`}
                aria-invalid={wrongCredentials || undefined}
                required
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="login-password" className={styles.label}>Password</label>
            <div className={styles.inputWrap}>
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Your password"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                className={`${styles.input} ${wrongCredentials ? styles.inputError : ""}`}
                aria-invalid={wrongCredentials || undefined}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className={styles.eye}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </button>
            </div>
          </div>

          <div className={styles.row}>
            <Link href="/forgot-password" className={styles.link}>
              Forgot password?
            </Link>
          </div>

          <button type="submit" disabled={isLoading} className={styles.btn}>
            {isLoading && <Loader2Icon size={18} className="animate-spin" aria-hidden="true" />}
            {isLoading ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>

      <div className={styles.foot}>© {new Date().getFullYear()} Ministry of Mines · Office Guide</div>
    </div>
  );
}
