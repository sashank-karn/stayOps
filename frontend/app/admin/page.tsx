"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import ProfileEditModal from "../components/ProfileEditModal";
import { AppShell, NavItem } from "../components/AppShell";
import { AgentDirectory, AgentProfile } from "../components/AgentDirectory";
import { OrchestrationView, WorkflowSummary } from "../components/OrchestrationView";
import { ChatCopilotPanel } from "../components/ChatCopilotPanel";
import {
  IconActivity,
  IconAlert,
  IconBot,
  IconBuilding,
  IconCalendar,
  IconCheck,
  IconMessage,
  IconRefresh,
  IconShield,
  IconUsers,
  IconWorkflow,
} from "../components/Icons";
import { apiFetch } from "../lib/api";
import { routeForRole, useAuth } from "../lib/useAuth";

type AdminTab =
  | "governance"
  | "orchestration"
  | "agents"
  | "users"
  | "properties"
  | "whatsapp"
  | "calendar"
  | "diagnostics";

export default function AdminConsolePage() {
  const { user, setUser, loading: authLoading, unauthorized, logout } = useAuth(["admin"]);

  const [activeTab, setActiveTab] = useState<AdminTab>("orchestration");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  // Core data
  const [metrics, setMetrics] = useState<any>(null);
  const [properties, setProperties] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [integrations, setIntegrations] = useState<any>(null);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [whatsappFeed, setWhatsappFeed] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState("");

  // Governance actions
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("Approved via Admin Console");
  const [approvalNotice, setApprovalNotice] = useState("");

  // User actions
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [userNotice, setUserNotice] = useState("");

  // Property modal
  const [propertyModalOpen, setPropertyModalOpen] = useState(false);
  const [savingProperty, setSavingProperty] = useState(false);
  const [newProp, setNewProp] = useState({
    name: "",
    code: "",
    address: "",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560034",
    total_floors: 3,
    amenities: "Wi-Fi, Meals, Security, Housekeeping",
  });

  // WhatsApp
  const [waPhone, setWaPhone] = useState("+91 98765 43210");
  const [waMessage, setWaMessage] = useState("StayOps Alert: Rent payment receipt has been credited to your resident ledger.");
  const [waSending, setWaSending] = useState(false);
  const [waNotice, setWaNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // Calendar modal
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [schedulingEvent, setSchedulingEvent] = useState(false);
  const [newEvent, setNewEvent] = useState({
    title: "Guided Property Tour",
    description: "Scheduled visit for prospective resident",
    start_time: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
    attendee_email: "operations@stayops.ai",
    location: "StayOps TechPG, Koramangala",
  });

  const loadAllAdminData = useCallback(async () => {
    setDataError("");
    try {
      const [mRes, pRes, uRes, appRes, wRes, agRes, intRes, diagRes, calRes, waRes] = await Promise.all([
        apiFetch("/api/dashboard/metrics"),
        apiFetch("/api/properties"),
        apiFetch("/api/users"),
        apiFetch("/api/approvals"),
        apiFetch("/api/workflows?limit=30"),
        apiFetch("/api/agents"),
        apiFetch("/api/integrations/status"),
        apiFetch("/api/health/diagnostics"),
        apiFetch("/api/calendar/events"),
        apiFetch("/api/notifications/whatsapp"),
      ]);

      if (mRes.ok) setMetrics(await mRes.json());
      if (pRes.ok) setProperties(await pRes.json());
      if (uRes.ok) setUsers(await uRes.json());
      if (appRes.ok) setApprovals(await appRes.json());
      if (wRes.ok) setWorkflows(await wRes.json());
      if (agRes.ok) setAgents(await agRes.json());
      if (intRes.ok) setIntegrations(await intRes.json());
      if (diagRes.ok) setDiagnostics(await diagRes.json());
      if (calRes.ok) {
        const calData = await calRes.json();
        setCalendarEvents(Array.isArray(calData) ? calData : calData.events || []);
      }
      if (waRes.ok) {
        const waData = await waRes.json();
        setWhatsappFeed(Array.isArray(waData) ? waData : waData.messages || []);
      }
    } catch {
      setDataError("Unable to load some admin data. Check backend connectivity.");
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && user && !unauthorized) {
      loadAllAdminData();
    }
  }, [authLoading, user, unauthorized, loadAllAdminData]);

  const handleReviewApproval = async (approvalId: string, action: "approved" | "rejected") => {
    setReviewingId(approvalId);
    setApprovalNotice("");
    try {
      const res = await apiFetch(`/api/approvals/${approvalId}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reviewed_by: user?.full_name || "Admin",
          notes: reviewNote,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Review failed.");
      }
      setApprovalNotice(`Request ${action} successfully.`);
      await loadAllAdminData();
    } catch (err: any) {
      setApprovalNotice(err.message || "Error reviewing approval.");
    } finally {
      setReviewingId(null);
    }
  };

  const handleSimulateApproval = async () => {
    try {
      const res = await apiFetch("/api/approvals/simulate", { method: "POST" });
      if (res.ok) {
        setApprovalNotice("Simulated a high-cost maintenance approval request.");
        await loadAllAdminData();
      }
    } catch {
      setApprovalNotice("Failed to simulate approval.");
    }
  };

  const handleUpdateUser = async (userId: string, updates: { role?: string; is_active?: boolean }) => {
    setUpdatingUserId(userId);
    setUserNotice("");
    try {
      const res = await apiFetch(`/api/users/${userId}/role`, {
        method: "PUT",
        body: JSON.stringify(updates),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Update failed.");
      }
      setUserNotice("User access updated.");
      await loadAllAdminData();
    } catch (err: any) {
      setUserNotice(err.message || "Could not update user.");
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProperty) return;
    setSavingProperty(true);
    try {
      const res = await apiFetch("/api/properties", {
        method: "POST",
        body: JSON.stringify({
          ...newProp,
          total_floors: Number(newProp.total_floors),
          amenities: newProp.amenities.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to create property.");
      }
      setPropertyModalOpen(false);
      setNewProp({
        name: "",
        code: "",
        address: "",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560034",
        total_floors: 3,
        amenities: "Wi-Fi, Meals, Security, Housekeeping",
      });
      await loadAllAdminData();
    } catch (err: any) {
      setDataError(err.message || "Unable to create property.");
    } finally {
      setSavingProperty(false);
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waSending) return;
    setWaSending(true);
    setWaNotice(null);
    try {
      const res = await apiFetch("/api/notifications/whatsapp", {
        method: "POST",
        body: JSON.stringify({ to_phone: waPhone, message: waMessage }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "WhatsApp dispatch failed.");
      }
      setWaNotice({ tone: "success", text: "Message dispatched and logged." });
      await loadAllAdminData();
    } catch (err: any) {
      setWaNotice({ tone: "error", text: err.message || "Failed to dispatch WhatsApp message." });
    } finally {
      setWaSending(false);
    }
  };

  const handleScheduleEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (schedulingEvent) return;
    setSchedulingEvent(true);
    try {
      const res = await apiFetch("/api/calendar/schedule", {
        method: "POST",
        body: JSON.stringify(newEvent),
      });
      if (res.ok) {
        setCalendarModalOpen(false);
        await loadAllAdminData();
      }
    } finally {
      setSchedulingEvent(false);
    }
  };

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
        Verifying administrator session...
      </div>
    );
  }

  if (unauthorized) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div className="card" style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ margin: "0 0 8px 0", fontSize: 18 }}>Access Restricted</h1>
          <p style={{ margin: "0 0 16px 0", color: "#475569", fontSize: 13 }}>
            This console requires an Administrator account. You are signed in as{" "}
            <strong>{user?.role.replace("_", " ")}</strong>.
          </p>
          <Link href={routeForRole(user?.role)} className="btn-primary" style={{ textDecoration: "none" }}>
            Go to your workspace
          </Link>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const pendingApprovals = approvals.filter((a) => a.status === "pending");

  const navItems: NavItem[] = [
    { id: "orchestration", label: "Orchestration", icon: <IconWorkflow size={16} />, badge: workflows.length, section: "Multi-Agent System" },
    { id: "agents", label: "Agent Team", icon: <IconBot size={16} />, badge: agents.length, section: "Multi-Agent System" },
    {
      id: "governance",
      label: "Safety Approvals",
      icon: <IconShield size={16} />,
      badge: pendingApprovals.length,
      badgeTone: pendingApprovals.length > 0 ? "danger" : "default",
      section: "Operations",
    },
    { id: "properties", label: "Properties", icon: <IconBuilding size={16} />, badge: properties.length, section: "Operations" },
    { id: "users", label: "User Access", icon: <IconUsers size={16} />, badge: users.length, section: "Operations" },
    { id: "whatsapp", label: "WhatsApp Bus", icon: <IconMessage size={16} />, section: "Integrations" },
    { id: "calendar", label: "Calendar", icon: <IconCalendar size={16} />, section: "Integrations" },
    { id: "diagnostics", label: "Diagnostics", icon: <IconActivity size={16} />, section: "Integrations" },
  ];

  const tabMeta: Record<AdminTab, { title: string; subtitle: string }> = {
    orchestration: {
      title: "Multi-Agent Orchestration",
      subtitle: "Live workflow lifecycle, sequential vs. parallel execution, and task output inspection",
    },
    agents: {
      title: "Specialized Agent Team",
      subtitle: "Real-time agent status, responsibilities, current assignments, and activity timelines",
    },
    governance: {
      title: "Safety Approvals & Governance",
      subtitle: "Human-in-the-loop review queue for high-cost repairs and sensitive actions",
    },
    properties: {
      title: "Properties & Inventory",
      subtitle: "Portfolio properties, room capacity, and bed occupancy",
    },
    users: {
      title: "User Directory & Access Control",
      subtitle: "Manage roles and account activation across admins, managers, and residents",
    },
    whatsapp: {
      title: "WhatsApp Notification Bus",
      subtitle: "Dispatch and inspect WhatsApp Cloud API messages",
    },
    calendar: {
      title: "Operations Calendar",
      subtitle: "Scheduled property tours and inspection events",
    },
    diagnostics: {
      title: "System Diagnostics",
      subtitle: "Integration health, database driver, and agent bus telemetry",
    },
  };

  return (
    <AppShell
      title={tabMeta[activeTab].title}
      subtitle={tabMeta[activeTab].subtitle}
      workspaceLabel="Admin Console"
      user={user}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as AdminTab)}
      onLogout={logout}
      onEditProfile={() => setProfileModalOpen(true)}
      headerActions={
        <button type="button" onClick={loadAllAdminData} className="btn-secondary">
          <IconRefresh size={14} />
          <span>Refresh</span>
        </button>
      }
    >
      {dataError && (
        <div
          role="alert"
          style={{
            marginBottom: 16,
            padding: "10px 14px",
            borderRadius: 8,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#b91c1c",
            fontSize: 13,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <IconAlert size={16} />
          <span>{dataError}</span>
        </div>
      )}

      {/* Portfolio KPI Bar */}
      <div className="grid-kpi" style={{ marginBottom: 20 }}>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>
            Portfolio Occupancy
          </div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {metrics?.occupancy?.occupancy_rate_percent ?? 0}%
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {metrics?.occupancy?.occupied_beds ?? 0} of {metrics?.occupancy?.total_beds ?? 0} beds
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>
            Workflows Executed
          </div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {workflows.length}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Across {agents.length} specialized agents
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>
            Pending Approvals
          </div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: pendingApprovals.length > 0 ? "#b45309" : "#0f172a" }}>
            {pendingApprovals.length}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Human-in-the-loop safety gates
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>
            Active Users
          </div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {users.filter((u) => u.is_active).length}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {users.length} total registered accounts
          </div>
        </div>
      </div>

      {loadingData ? (
        <div className="card" style={{ padding: 40, textAlign: "center", color: "#64748b" }}>
          Loading workspace data...
        </div>
      ) : (
        <>
          {activeTab === "orchestration" && (
            <OrchestrationView
              workflows={workflows}
              initialWorkflowId={selectedWorkflowId}
              canDispatch={true}
              canApprove={true}
              onWorkflowsChanged={loadAllAdminData}
            />
          )}

          {activeTab === "agents" && (
            <AgentDirectory
              agents={agents}
              onRefresh={loadAllAdminData}
              onSelectWorkflow={(wfId) => {
                setSelectedWorkflowId(wfId);
                setActiveTab("orchestration");
              }}
            />
          )}

          {activeTab === "governance" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Approval Queue ({approvals.length})</h2>
                  <p style={{ margin: "2px 0 0 0", fontSize: 12, color: "#64748b" }}>
                    High-cost maintenance and policy exceptions paused by the Orchestrator for human sign-off.
                  </p>
                </div>
                <button type="button" onClick={handleSimulateApproval} className="btn-secondary">
                  Simulate High-Cost Gate
                </button>
              </div>

              {approvalNotice && (
                <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 6, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#15803d", fontSize: 12 }}>
                  {approvalNotice}
                </div>
              )}

              {approvals.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                  No approval requests in queue.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {approvals.map((app) => (
                    <div key={app.id} style={{ padding: 14, border: "1px solid #e2e8f0", borderRadius: 8, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                      <div style={{ flex: "1 1 300px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <strong style={{ fontSize: 14 }}>{app.action_type.replace(/_/g, " ")}</strong>
                          <span className={`badge ${app.status === "approved" ? "badge-success" : app.status === "rejected" ? "badge-danger" : "badge-warning"}`}>
                            {app.status}
                          </span>
                          <span className="badge badge-neutral tabular-nums">₹{Number(app.estimated_cost || 0).toLocaleString()}</span>
                        </div>
                        <div style={{ fontSize: 13, color: "#475569", marginTop: 4 }}>{app.description}</div>
                        <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                          Agent: {app.agent_name} · {new Date(app.created_at).toLocaleString()}
                        </div>
                      </div>
                      {app.status === "pending" && (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <input
                            type="text"
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            placeholder="Review notes"
                            style={{ width: 180 }}
                          />
                          <button
                            type="button"
                            disabled={reviewingId === app.id}
                            onClick={() => handleReviewApproval(app.id, "approved")}
                            className="btn-primary"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === app.id}
                            onClick={() => handleReviewApproval(app.id, "rejected")}
                            className="btn-danger"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "properties" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Managed Properties ({properties.length})</h2>
                <button type="button" onClick={() => setPropertyModalOpen(true)} className="btn-primary">
                  Add Property
                </button>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Property</th>
                      <th>Code</th>
                      <th>City</th>
                      <th>Rooms</th>
                      <th>Beds (Free / Total)</th>
                      <th>Pending Tours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {properties.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div style={{ fontSize: 11, color: "#64748b" }}>{p.address}</div>
                        </td>
                        <td><code>{p.code}</code></td>
                        <td>{p.city}</td>
                        <td className="tabular-nums">{p.total_rooms}</td>
                        <td className="tabular-nums">{p.available_beds} / {p.total_beds}</td>
                        <td className="tabular-nums">{p.pending_visits ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "users" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>User Directory ({users.length})</h2>
              </div>
              {userNotice && (
                <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 6, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#15803d", fontSize: 12 }}>
                  {userNotice}
                </div>
              )}
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Verified</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{u.full_name}</div>
                          <div style={{ fontSize: 12, color: "#64748b" }}>{u.email}</div>
                        </td>
                        <td>
                          <select
                            value={u.role}
                            disabled={updatingUserId === u.id}
                            onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                            aria-label={`Role for ${u.email}`}
                            style={{ width: 160 }}
                          >
                            <option value="admin">admin</option>
                            <option value="property_manager">property_manager</option>
                            <option value="tenant">tenant</option>
                          </select>
                        </td>
                        <td>
                          <span className={`badge ${u.is_verified ? "badge-success" : "badge-neutral"}`}>
                            {u.is_verified ? "Verified" : "Pending"}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${u.is_active ? "badge-success" : "badge-danger"}`}>
                            {u.is_active ? "Active" : "Disabled"}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            disabled={updatingUserId === u.id || u.id === user.id}
                            onClick={() => handleUpdateUser(u.id, { is_active: !u.is_active })}
                            className="btn-secondary"
                            style={{ padding: "5px 10px", fontSize: 12 }}
                          >
                            {u.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "whatsapp" && (
            <div className="grid-2">
              <div className="card">
                <h2 style={{ margin: "0 0 8px 0", fontSize: 16, fontWeight: 700 }}>Send WhatsApp Message</h2>
                <p style={{ margin: "0 0 14px 0", fontSize: 12, color: "#64748b" }}>
                  Dispatches through Meta WhatsApp Cloud API or local simulator fallback.
                </p>
                <form onSubmit={handleSendWhatsApp} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <label htmlFor="wa-phone" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                      Recipient phone
                    </label>
                    <input id="wa-phone" type="text" required value={waPhone} onChange={(e) => setWaPhone(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="wa-msg" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                      Message
                    </label>
                    <textarea id="wa-msg" rows={4} required value={waMessage} onChange={(e) => setWaMessage(e.target.value)} />
                  </div>
                  {waNotice && (
                    <div
                      style={{
                        padding: "8px 10px",
                        borderRadius: 6,
                        fontSize: 12,
                        background: waNotice.tone === "success" ? "#f0fdf4" : "#fef2f2",
                        color: waNotice.tone === "success" ? "#15803d" : "#b91c1c",
                      }}
                    >
                      {waNotice.text}
                    </div>
                  )}
                  <button type="submit" disabled={waSending} className="btn-primary">
                    {waSending ? "Sending..." : "Send Message"}
                  </button>
                </form>
              </div>
              <div className="card">
                <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Recent Message Feed ({whatsappFeed.length})</h2>
                {whatsappFeed.length === 0 ? (
                  <div style={{ fontSize: 13, color: "#64748b" }}>No messages logged yet.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 360, overflowY: "auto" }}>
                    {whatsappFeed.map((m, idx) => (
                      <div key={idx} style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12 }}>
                        <div style={{ fontWeight: 600, color: "#0f172a" }}>{m.to || m.phone || "Resident"}</div>
                        <div style={{ color: "#475569", marginTop: 2 }}>{m.message || m.body}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "calendar" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Scheduled Events ({calendarEvents.length})</h2>
                <button type="button" onClick={() => setCalendarModalOpen(true)} className="btn-primary">
                  Schedule Event
                </button>
              </div>
              {calendarEvents.length === 0 ? (
                <div style={{ fontSize: 13, color: "#64748b" }}>No scheduled calendar events.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {calendarEvents.map((ev, i) => (
                    <div key={i} style={{ padding: 12, border: "1px solid #e2e8f0", borderRadius: 8, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{ev.title}</div>
                        <div style={{ fontSize: 12, color: "#64748b" }}>{ev.location} · {ev.attendee_email}</div>
                      </div>
                      <span className="badge badge-neutral">{ev.start_time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "diagnostics" && (
            <div className="grid-2">
              <div className="card">
                <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Infrastructure &amp; Integrations</h2>
                {integrations ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Database Driver</span>
                      <strong>{integrations.database_type || integrations.database_driver}</strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Active LLM Provider</span>
                      <strong>{integrations.active_llm_provider}</strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Email OTP Delivery</span>
                      <span className={`badge ${integrations.email_smtp_configured ? "badge-success" : "badge-neutral"}`}>
                        {integrations.email_smtp_configured ? "Configured" : "Dev Mode"}
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>WhatsApp Cloud API</span>
                      <span className={`badge ${integrations.whatsapp_configured ? "badge-success" : "badge-neutral"}`}>
                        {integrations.whatsapp_configured ? "Configured" : "Simulator"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "#64748b", fontSize: 13 }}>Diagnostics unavailable.</div>
                )}
              </div>

              <div className="card">
                <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Agent Bus Health</h2>
                {diagnostics ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Bus Status</span>
                      <span className="badge badge-success">
                        <IconCheck size={12} />
                        <span>{diagnostics.status}</span>
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Registered Agents</span>
                      <strong className="tabular-nums">{diagnostics.agent_bus?.registered_agents_count ?? 7}</strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Total Inventory Beds</span>
                      <strong className="tabular-nums">{diagnostics.system_state?.total_inventory_beds ?? 0}</strong>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "#64748b", fontSize: 13 }}>Agent diagnostics unavailable.</div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Add Property Modal */}
      {propertyModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add Property">
          <div className="modal-content">
            <h3 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Add Managed Property</h3>
            <form onSubmit={handleCreateProperty} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="text"
                required
                placeholder="Property name"
                value={newProp.name}
                onChange={(e) => setNewProp({ ...newProp, name: e.target.value })}
              />
              <input
                type="text"
                required
                placeholder="Property code (e.g. SO-BLR-HSR)"
                value={newProp.code}
                onChange={(e) => setNewProp({ ...newProp, code: e.target.value })}
              />
              <input
                type="text"
                required
                placeholder="Street address"
                value={newProp.address}
                onChange={(e) => setNewProp({ ...newProp, address: e.target.value })}
              />
              <div className="grid-2">
                <input
                  type="text"
                  required
                  placeholder="City"
                  value={newProp.city}
                  onChange={(e) => setNewProp({ ...newProp, city: e.target.value })}
                />
                <input
                  type="number"
                  min={1}
                  required
                  placeholder="Floors"
                  value={newProp.total_floors}
                  onChange={(e) => setNewProp({ ...newProp, total_floors: Number(e.target.value) })}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setPropertyModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={savingProperty} className="btn-primary">
                  {savingProperty ? "Saving..." : "Create Property"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Schedule Calendar Event Modal */}
      {calendarModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Schedule Calendar Event">
          <div className="modal-content">
            <h3 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Schedule Operations Event</h3>
            <form onSubmit={handleScheduleEvent} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="text"
                required
                value={newEvent.title}
                onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
                placeholder="Event title"
              />
              <input
                type="datetime-local"
                required
                value={newEvent.start_time}
                onChange={(e) => setNewEvent({ ...newEvent, start_time: e.target.value })}
              />
              <input
                type="email"
                required
                value={newEvent.attendee_email}
                onChange={(e) => setNewEvent({ ...newEvent, attendee_email: e.target.value })}
                placeholder="Attendee email"
              />
              <input
                type="text"
                required
                value={newEvent.location}
                onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })}
                placeholder="Location"
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setCalendarModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={schedulingEvent} className="btn-primary">
                  {schedulingEvent ? "Scheduling..." : "Schedule"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ProfileEditModal
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        currentUser={user}
        onProfileUpdated={(updated) => setUser(updated)}
      />

      <ChatCopilotPanel
        roleContext="admin"
        userEmail={user.email}
        initialGreeting="Admin Assistant ready. Ask for portfolio diagnostics, rent audits, vacancy exposure, or approval summaries."
        suggestions={[
          "Assess portfolio occupancy and 30-day downtime loss",
          "Audit overdue rent payments",
          "Check pending safety approvals",
        ]}
        onActionCompleted={loadAllAdminData}
      />
    </AppShell>
  );
}
