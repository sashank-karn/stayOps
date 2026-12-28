"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AuthUser } from "../lib/api";
import { IconLogOut, IconMenu, IconX, StayOpsMark } from "./Icons";

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number | string;
  badgeTone?: "default" | "danger" | "warning";
  section?: string;
}

interface AppShellProps {
  title: string;
  subtitle?: string;
  workspaceLabel: string;
  user: AuthUser;
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onLogout: () => void;
  onEditProfile?: () => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({
  title,
  subtitle,
  workspaceLabel,
  user,
  navItems,
  activeTab,
  onTabChange,
  onLogout,
  onEditProfile,
  headerActions,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const sections: string[] = [];
  navItems.forEach((item) => {
    const sec = item.section || "Workspace";
    if (!sections.includes(sec)) sections.push(sec);
  });

  const initials = (user.full_name || user.email || "U")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="app-layout">
      <div
        className={`sidebar-backdrop ${mobileOpen ? "open" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${mobileOpen ? "open" : ""}`} aria-label="Workspace navigation">
        <div className="sidebar-header">
          <Link href="/" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none" }}>
            <StayOpsMark size={28} />
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", lineHeight: 1.2 }}>
                StayOps
              </div>
              <div style={{ fontSize: 11, color: "#64748b", fontWeight: 500 }}>{workspaceLabel}</div>
            </div>
          </Link>
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
          >
            <IconX size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {sections.map((section) => (
            <div key={section}>
              <div className="sidebar-section-title">{section}</div>
              {navItems
                .filter((i) => (i.section || "Workspace") === section)
                .map((item) => {
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onTabChange(item.id);
                        setMobileOpen(false);
                      }}
                      className={`sidebar-item ${isActive ? "active" : ""}`}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
                        <span style={{ display: "inline-flex", opacity: isActive ? 1 : 0.75 }}>{item.icon}</span>
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge !== 0 && (
                        <span
                          className={`badge ${
                            item.badgeTone === "danger"
                              ? "badge-danger"
                              : item.badgeTone === "warning"
                              ? "badge-warning"
                              : "badge-neutral"
                          }`}
                          style={{ padding: "1px 6px", fontSize: 11 }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 6,
                background: "var(--ink)",
                color: "#ffffff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#0f172a",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {user.full_name}
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: "#64748b",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {user.role.replace("_", " ")}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            {onEditProfile && (
              <button
                type="button"
                onClick={onEditProfile}
                className="btn-secondary"
                style={{ flex: 1, padding: "6px 8px", fontSize: 12 }}
              >
                Profile
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="btn-secondary"
              style={{ flex: 1, padding: "6px 8px", fontSize: 12 }}
            >
              <IconLogOut size={13} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </aside>

      <div className="main-content">
        <header className="top-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
            >
              <IconMenu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "#0f172a", lineHeight: 1.25 }}>
                {title}
              </h1>
              {subtitle && (
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 1 }}>{subtitle}</div>
              )}
            </div>
          </div>

          {headerActions && <div style={{ display: "flex", alignItems: "center", gap: 8 }}>{headerActions}</div>}
        </header>

        <main className="content-body">{children}</main>
      </div>
    </div>
  );
}
