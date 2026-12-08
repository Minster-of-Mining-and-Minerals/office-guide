"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { AlertCircleIcon, EyeIcon, EyeOffIcon, Loader2Icon } from "lucide-react";

import { AuthBrandMini, AuthShell, authStyles as styles } from "@/components/auth/AuthShell";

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

export default function ExternalLogin() {
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status, update } = useSession();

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
    <AuthShell backHref="/" backLabel="Back to the office guide">
        {/* ── Right: sign-in form ── */}
        <form onSubmit={onSubmit} className={styles.form} noValidate>
          <AuthBrandMini />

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
    </AuthShell>
  );
}
