"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { routeForRole, useAuth } from "../lib/useAuth";

export default function DashboardRouter() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user) {
      router.replace(routeForRole(user.role));
    }
  }, [loading, user, router]);

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#f8fafc",
        color: "#475569",
        fontSize: 14,
        fontWeight: 500,
      }}
    >
      Verifying session and routing to your workspace...
    </div>
  );
}
