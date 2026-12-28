"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, setStoredAuth } from "../lib/api";
import { routeForRole } from "../lib/useAuth";
import { IconAlert, IconCheck, StayOpsMark } from "../components/Icons";

export default function LoginPage() {
  const router = useRouter();
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authFullName, setAuthFullName] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authRole, setAuthRole] = useState("property_manager");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authSuccessNotice, setAuthSuccessNotice] = useState("");
  const [authOtp, setAuthOtp] = useState("");
  const [authStep, setAuthStep] = useState<"details" | "otp">("details");
  const [loading, setLoading] = useState(false);
  const [otpCountdown, setOtpCountdown] = useState(0);

  useEffect(() => {
    if (otpCountdown <= 0) return;
    const timer = setInterval(() => {
      setOtpCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpCountdown]);

  const switchMode = (mode: "login" | "register" | "forgot") => {
    setAuthMode(mode);
    setAuthStep("details");
    setAuthError("");
    setAuthSuccessNotice("");
    setAuthOtp("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setAuthError("");
    setAuthSuccessNotice("");

    const email = authEmail.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      setAuthError("Please enter a valid email address.");
      return;
    }

    setLoading(true);
    try {
      if (authMode === "login") {
        if (!authPassword) {
          throw new Error("Please enter your password.");
        }
        const res = await apiFetch("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password: authPassword }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || "Invalid email or password.");
        }
        setStoredAuth(data.user, data.access_token);
        router.push(routeForRole(data.user?.role));
        return;
      }

      if (authMode === "register") {
        if (authStep === "details") {
          if (!authFullName.trim()) throw new Error("Full name is required.");
          if (!/^\+?[0-9\s()\-]{7,25}$/.test(authPhone.trim()) || authPhone.replace(/\D/g, "").length < 7 || authPhone.replace(/\D/g, "").length > 16) throw new Error("Enter a valid phone number, including country code.");
          if (authPassword.length < 6) throw new Error("Password must be at least 6 characters.");

          const otpRes = await apiFetch("/api/auth/send-otp", {
            method: "POST",
            body: JSON.stringify({
              email,
              full_name: authFullName.trim(),
              role: authRole,
              purpose: "registration",
            }),
          });
          const otpData = await otpRes.json();
          if (!otpRes.ok) {
            throw new Error(otpData.detail || "Unable to send verification code.");
          }
          setAuthStep("otp");
          setOtpCountdown(60);
          setAuthOtp("");
          setAuthSuccessNotice(
            otpData.dev_otp
              ? `Verification code sent to ${email}. Development OTP: ${otpData.dev_otp}`
              : `Verification code sent to ${email}. Check your inbox.`
          );
          return;
        }

        const cleanedOtp = authOtp.trim();
        if (cleanedOtp.length !== 6) {
          throw new Error("Enter the 6-digit verification code.");
        }
        const regRes = await apiFetch("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            password: authPassword,
            full_name: authFullName.trim(),
            phone: authPhone.trim(),
            role: authRole,
            otp: cleanedOtp,
          }),
        });
        const regData = await regRes.json();
        if (!regRes.ok) {
          throw new Error(regData.detail || "Verification failed.");
        }
        setStoredAuth(regData.user, regData.access_token);
        router.push(routeForRole(regData.user?.role));
        return;
      }

      if (authMode === "forgot") {
        if (authStep === "details") {
          const res = await apiFetch("/api/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.detail || "Unable to send password reset code.");
          }
          setAuthStep("otp");
          setOtpCountdown(60);
          setAuthOtp("");
          setResetNewPassword("");
          setResetConfirmPassword("");
          setAuthSuccessNotice(
            data.dev_otp
              ? `Reset code sent to ${email}. Development OTP: ${data.dev_otp}`
              : `Password reset code sent to ${email}.`
          );
          return;
        }

        if (authOtp.trim().length !== 6) {
          throw new Error("Enter the 6-digit reset code.");
        }
        if (resetNewPassword.length < 6) {
          throw new Error("New password must be at least 6 characters.");
        }
        if (resetNewPassword !== resetConfirmPassword) {
          throw new Error("Passwords do not match.");
        }

        const res = await apiFetch("/api/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({
            email,
            otp: authOtp.trim(),
            new_password: resetNewPassword,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || "Password reset failed.");
        }
        setAuthMode("login");
        setAuthStep("details");
        setAuthPassword("");
        setAuthSuccessNotice("Password updated. Sign in with your new credentials.");
      }
    } catch (err: any) {
      setAuthError(err.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (otpCountdown > 0 || loading) return;
    setLoading(true);
    setAuthError("");
    try {
      const endpoint = authMode === "forgot" ? "/api/auth/forgot-password" : "/api/auth/send-otp";
      const res = await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify({
          email: authEmail.trim().toLowerCase(),
          purpose: authMode === "forgot" ? "password_reset" : "registration",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to resend code.");
      setOtpCountdown(60);
      setAuthSuccessNotice(
        data.dev_otp ? `New code sent. Development OTP: ${data.dev_otp}` : `New code sent to ${authEmail}.`
      );
    } catch (err: any) {
      setAuthError(err.message || "Could not resend verification code.");
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (email: string, password: string) => {
    switchMode("login");
    setAuthEmail(email);
    setAuthPassword(password);
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--bg)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div style={{ width: "100%", maxWidth: 420 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <Link href="/" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none" }}>
            <StayOpsMark size={28} />
            <span style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>StayOps AI</span>
          </Link>
          <Link href="/" style={{ fontSize: 12, color: "#64748b", textDecoration: "none" }}>
            Back to overview
          </Link>
        </div>

        <div className="card" style={{ padding: 26 }}>
          <h1 style={{ margin: "0 0 4px 0", fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
            {authMode === "login"
              ? "Sign in to StayOps"
              : authMode === "register"
              ? "Create your account"
              : "Reset your password"}
          </h1>
          <p style={{ margin: "0 0 18px 0", fontSize: 13, color: "#64748b" }}>
            {authMode === "login"
              ? "Access your operations console, resident portal, or admin workspace."
              : authMode === "register"
              ? "Register as a property manager or resident with email verification."
              : "Verify your email to set a new password."}
          </p>

          {authError && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                padding: "10px 12px",
                borderRadius: 8,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#b91c1c",
                fontSize: 13,
                marginBottom: 14,
              }}
            >
              <IconAlert size={16} />
              <span>{authError}</span>
            </div>
          )}

          {authSuccessNotice && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                padding: "10px 12px",
                borderRadius: 8,
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                color: "#15803d",
                fontSize: 13,
                marginBottom: 14,
              }}
            >
              <IconCheck size={16} />
              <span>{authSuccessNotice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {authMode === "register" && authStep === "details" && (
              <>
                <div>
                  <label htmlFor="auth-fullname" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                    Full name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    value={authFullName}
                    onChange={(e) => setAuthFullName(e.target.value)}
                    placeholder="Rajesh Sharma"
                  />
                </div>
                <div>
                  <label htmlFor="auth-phone" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>Phone number</label>
                  <input id="auth-phone" type="tel" required autoComplete="tel" value={authPhone} onChange={(e) => setAuthPhone(e.target.value)} placeholder="+91 98765 43210" />
                  <p style={{ fontSize: 12, color: "#64748b", margin: "5px 0 0" }}>Phone verification is not available yet. We verify your email.</p>
                </div>
                <div>
                  <label htmlFor="auth-role" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                    Account role
                  </label>
                  <select id="auth-role" value={authRole} onChange={(e) => setAuthRole(e.target.value)}>
                    <option value="property_manager">Property Manager</option>
                    <option value="tenant">Resident / Tenant</option>
                  </select>
                </div>
              </>
            )}

            {(authStep === "details" || authMode === "login") && (
              <div>
                <label htmlFor="auth-email" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="name@company.com"
                />
              </div>
            )}

            {(authMode === "login" || (authMode === "register" && authStep === "details")) && (
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label htmlFor="auth-password" style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Password
                  </label>
                  {authMode === "login" && (
                    <button
                      type="button"
                      onClick={() => switchMode("forgot")}
                      style={{ background: "none", border: "none", padding: 0, fontSize: 12, color: "#1d4ed8", fontWeight: 500 }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="Enter your password"
                />
              </div>
            )}

            {authStep === "otp" && (authMode === "register" || authMode === "forgot") && (
              <>
                <div>
                  <label htmlFor="auth-otp" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                    6-digit verification code
                  </label>
                  <input
                    id="auth-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={authOtp}
                    onChange={(e) => setAuthOtp(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className="tabular-nums"
                  />
                </div>

                {authMode === "forgot" && (
                  <>
                    <div>
                      <label htmlFor="reset-pass" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                        New password
                      </label>
                      <input
                        id="reset-pass"
                        type="password"
                        required
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        placeholder="At least 6 characters"
                      />
                    </div>
                    <div>
                      <label htmlFor="reset-confirm" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 4 }}>
                        Confirm new password
                      </label>
                      <input
                        id="reset-confirm"
                        type="password"
                        required
                        value={resetConfirmPassword}
                        onChange={(e) => setResetConfirmPassword(e.target.value)}
                        placeholder="Re-enter new password"
                      />
                    </div>
                  </>
                )}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <button
                    type="button"
                    onClick={() => setAuthStep("details")}
                    style={{ background: "none", border: "none", padding: 0, color: "#64748b" }}
                  >
                    Change details
                  </button>
                  <button
                    type="button"
                    disabled={otpCountdown > 0 || loading}
                    onClick={handleResendOtp}
                    style={{ background: "none", border: "none", padding: 0, color: otpCountdown > 0 ? "#94a3b8" : "#1d4ed8", fontWeight: 600 }}
                  >
                    {otpCountdown > 0 ? `Resend in ${otpCountdown}s` : "Resend code"}
                  </button>
                </div>
              </>
            )}

            <button type="submit" disabled={loading} className="btn-primary" style={{ width: "100%", padding: "10px 14px" }}>
              {loading
                ? "Please wait..."
                : authMode === "login"
                ? "Sign in"
                : authMode === "register"
                ? authStep === "details"
                  ? "Continue"
                  : "Verify & Create Account"
                : authStep === "details"
                ? "Send reset code"
                : "Reset password"}
            </button>
          </form>

          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid #f1f5f9", textAlign: "center", fontSize: 13, color: "#64748b" }}>
            {authMode === "login" ? (
              <>
                Need an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("register")}
                  style={{ background: "none", border: "none", padding: 0, color: "#1d4ed8", fontWeight: 600 }}
                >
                  Create one
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  style={{ background: "none", border: "none", padding: 0, color: "#1d4ed8", fontWeight: 600 }}
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>

        {/* Seeded local demo accounts helper */}
        <div className="card" style={{ marginTop: 12, padding: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 8 }}>
            Seeded Demo Accounts (populates login form)
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => fillDemo("admin@stayops.ai", "Admin@123")}
              className="btn-secondary"
              style={{ flex: 1, fontSize: 12, padding: "6px 8px" }}
            >
              Admin
            </button>
            <button
              type="button"
              onClick={() => fillDemo("manager@stayops.ai", "Manager@123")}
              className="btn-secondary"
              style={{ flex: 1, fontSize: 12, padding: "6px 8px" }}
            >
              Manager
            </button>
            <button
              type="button"
              onClick={() => fillDemo("resident@stayops.ai", "Resident@123")}
              className="btn-secondary"
              style={{ flex: 1, fontSize: 12, padding: "6px 8px" }}
            >
              Resident
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
