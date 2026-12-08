"use client";

import Link from "next/link";
import { KeyRoundIcon } from "lucide-react";

import { AuthBrandMini, AuthShell, authStyles as styles } from "@/components/auth/AuthShell";

/**
 * Passwords are reset by an administrator (Users page → Reset password);
 * there is no self-service reset. This page explains that, in the same
 * gold-horizon frame as the sign-in page.
 */
export default function ForgotPasswordPage() {
  return (
    <AuthShell backHref="/login" backLabel="Back to sign in">
      <div className={styles.notice}>
        <AuthBrandMini />

        <div className={styles.noticeIcon} aria-hidden="true">
          <KeyRoundIcon size={24} />
        </div>

        <div>
          <div className={styles.eyebrow}>Password help</div>
          <h1 className={styles.title}>Forgot your password?</h1>
        </div>

        <p className={styles.noticeText}>
          Passwords are reset by an administrator, so you can&apos;t reset it
          from here.
        </p>

        <ol className={styles.steps}>
          <li>Contact your system administrator or the ICT office.</li>
          <li>They reset your password and give you a temporary one.</li>
          <li>Sign in with it, then choose your own new password.</li>
        </ol>

        <Link href="/login" className={`${styles.btn} ${styles.btnLink}`}>
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  );
}
