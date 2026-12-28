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
  IconCreditCard,
  IconRefresh,
  IconShield,
  IconUsers,
  IconWorkflow,
  IconWrench,
} from "../components/Icons";
import { apiFetch } from "../lib/api";
import { routeForRole, useAuth } from "../lib/useAuth";

type ManagerTab =
  | "overview"
  | "properties"
  | "tenants"
  | "ledger"
  | "maintenance"
  | "approvals"
  | "orchestration"
  | "agents";

export default function ManagerHubPage() {
  const { user, setUser, loading: authLoading, unauthorized, logout } = useAuth(["property_manager", "admin"]);

  const [activeTab, setActiveTab] = useState<ManagerTab>("overview");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const [metrics, setMetrics] = useState<any>(null);
  const [properties, setProperties] = useState<any[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [rentRecords, setRentRecords] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [propertyVisits, setPropertyVisits] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [agents, setAgents] = useState<AgentProfile[]>([]);

  const [loadingData, setLoadingData] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  // Visits filter
  const [visitStatusFilter, setVisitStatusFilter] = useState<"all" | "pending" | "completed">("all");
  const [updatingVisitId, setUpdatingVisitId] = useState<string | null>(null);

  // Unit inventory drilldown
  const [selectedProp, setSelectedProp] = useState<any | null>(null);
  const [propertyRooms, setPropertyRooms] = useState<any[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [unitSearch, setUnitSearch] = useState("");
  const [unitStatusFilter, setUnitStatusFilter] = useState<"all" | "available" | "occupied" | "maintenance">("all");
  const [addRoomOpen, setAddRoomOpen] = useState(false);
  const [newRoom, setNewRoom] = useState({ room_number: "", floor_number: 1, room_type: "Double", base_rent: 14000 });
  const [addBedRoom, setAddBedRoom] = useState<any | null>(null);
  const [newBed, setNewBed] = useState({ bed_label: "B", monthly_rent: 14000 });

  // Quick lease modal
  const [leaseModalOpen, setLeaseModalOpen] = useState(false);
  const [creatingLease, setCreatingLease] = useState(false);
  const [newLease, setNewLease] = useState({
    full_name: "",
    email: "",
    phone: "",
    bed_id: "",
    monthly_rent: 14000,
    security_deposit: 28000,
  });
  const [availableBeds, setAvailableBeds] = useState<any[]>([]);

  // Ledger & Maintenance actions
  const [payingRecordId, setPayingRecordId] = useState<string | null>(null);
  const [sendingReminderId, setSendingReminderId] = useState<string | null>(null);
  const [sentReminders, setSentReminders] = useState<Record<string, boolean>>({});
  const [simulatingRepair, setSimulatingRepair] = useState(false);

  const loadData = useCallback(async () => {
    setErrorMsg("");
    try {
      const [mRes, pRes, tRes, rRes, tkRes, vRes, aRes, pvRes, wRes, agRes] = await Promise.all([
        apiFetch("/api/dashboard/metrics"),
        apiFetch("/api/properties"),
        apiFetch("/api/tenants"),
        apiFetch("/api/rent-records"),
        apiFetch("/api/tickets"),
        apiFetch("/api/vendors"),
        apiFetch("/api/approvals"),
        apiFetch("/api/property-visits"),
        apiFetch("/api/workflows?limit=25"),
        apiFetch("/api/agents"),
      ]);

      if (mRes.ok) setMetrics(await mRes.json());
      if (pRes.ok) {
        const props = await pRes.json();
        setProperties(props);
        if (!selectedProp && props.length > 0) {
          setSelectedProp(props[0]);
        }
      }
      if (tRes.ok) setTenants(await tRes.json());
      if (rRes.ok) setRentRecords(await rRes.json());
      if (tkRes.ok) setTickets(await tkRes.json());
      if (vRes.ok) setVendors(await vRes.json());
      if (aRes.ok) setApprovals(await aRes.json());
      if (pvRes.ok) setPropertyVisits(await pvRes.json());
      if (wRes.ok) setWorkflows(await wRes.json());
      if (agRes.ok) setAgents(await agRes.json());
    } catch {
      setErrorMsg("Unable to sync operational data.");
    } finally {
      setLoadingData(false);
    }
  }, [selectedProp]);

  const loadRoomsForProperty = useCallback(async (propertyId: string) => {
    setLoadingRooms(true);
    try {
      const res = await apiFetch(`/api/rooms?property_id=${propertyId}`);
      if (res.ok) {
        const rms = await res.json();
        setPropertyRooms(rms);
        const avail: any[] = [];
        rms.forEach((rm: any) => {
          (rm.beds || []).forEach((b: any) => {
            if (b.status === "available") {
              avail.push({ ...b, bed_label: b.label, monthly_rent: b.rent, room_number: rm.room_number, room_type: rm.room_type });
            }
          });
        });
        setAvailableBeds(avail);
      }
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && user && !unauthorized) {
      loadData();
    }
  }, [authLoading, user, unauthorized, loadData]);

  useEffect(() => {
    if (selectedProp?.id) {
      loadRoomsForProperty(selectedProp.id);
    }
  }, [selectedProp?.id, loadRoomsForProperty]);

  const handleVisitStatus = async (visitId: string, status: string) => {
    setUpdatingVisitId(visitId);
    try {
      const res = await apiFetch(`/api/property-visits/${visitId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        setActionNotice(`Visit marked as ${status}.`);
        await loadData();
      }
    } finally {
      setUpdatingVisitId(null);
    }
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProp) return;
    const res = await apiFetch("/api/rooms", {
      method: "POST",
      body: JSON.stringify({
        property_id: selectedProp.id,
        room_number: newRoom.room_number,
        floor_number: Number(newRoom.floor_number),
        room_type: newRoom.room_type,
        base_rent: Number(newRoom.base_rent),
      }),
    });
    if (res.ok) {
      setAddRoomOpen(false);
      setNewRoom({ room_number: "", floor_number: 1, room_type: "Double", base_rent: 14000 });
      await loadRoomsForProperty(selectedProp.id);
      await loadData();
    }
  };

  const handleAddBed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addBedRoom || !selectedProp) return;
    const res = await apiFetch(`/api/rooms/${addBedRoom.id}/beds`, {
      method: "POST",
      body: JSON.stringify({
        bed_label: newBed.bed_label,
        monthly_rent: Number(newBed.monthly_rent),
      }),
    });
    if (res.ok) {
      setAddBedRoom(null);
      await loadRoomsForProperty(selectedProp.id);
      await loadData();
    }
  };

  const handleToggleBedStatus = async (bedId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "available" ? "maintenance" : "available";
    const res = await apiFetch(`/api/beds/${bedId}/status`, {
      method: "PUT",
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok && selectedProp) {
      await loadRoomsForProperty(selectedProp.id);
      await loadData();
    }
  };

  const handleCreateQuickLease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingLease) return;
    setCreatingLease(true);
    setErrorMsg("");
    try {
      const res = await apiFetch("/api/leases/quick-create", {
        method: "POST",
        body: JSON.stringify({
          tenant_name: newLease.full_name,
          email: newLease.email,
          phone: newLease.phone,
          bed_id: newLease.bed_id,
          rent_amount: Number(newLease.monthly_rent),
          deposit_amount: Number(newLease.security_deposit),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Please check the lease details and try again.");
      setLeaseModalOpen(false);
      setActionNotice(data.email_status === "sent"
        ? "Lease created. The email provider accepted the confirmation for delivery. SMS is not configured."
        : "Lease created, but the confirmation email was not sent. Contact the resident and check email settings. SMS is not configured.");
      setNewLease({ full_name: "", email: "", phone: "", bed_id: "", monthly_rent: 14000, security_deposit: 28000 });
      await loadData();
      if (selectedProp) await loadRoomsForProperty(selectedProp.id);
    } catch (err: any) {
      setErrorMsg(err.message || "Lease creation failed.");
    } finally {
      setCreatingLease(false);
    }
  };

  const handleMarkPaid = async (recordId: string, amount: number) => {
    setPayingRecordId(recordId);
    try {
      const res = await apiFetch(`/api/rent-records/${recordId}/pay`, {
        method: "POST",
        body: JSON.stringify({ amount, payment_method: "UPI", notes: "Recorded by Property Manager" }),
      });
      if (res.ok) {
        setActionNotice("Rent payment recorded.");
        await loadData();
      }
    } finally {
      setPayingRecordId(null);
    }
  };

  const handleSendReminder = async (rec: any) => {
    setSendingReminderId(rec.id);
    try {
      await apiFetch("/api/agents/dispatch", {
        method: "POST",
        body: JSON.stringify({
          prompt: `Draft and log rent payment reminder for ${rec.tenant_name} (Room ${rec.room_number}, balance ₹${rec.balance_remaining}).`,
          target_agent: "collections",
        }),
      });
      setSentReminders((prev) => ({ ...prev, [rec.id]: true }));
      setActionNotice(`Reminder logged for ${rec.tenant_name}.`);
    } finally {
      setSendingReminderId(null);
    }
  };

  const handleTicketStatus = async (ticketId: string, status: string) => {
    const res = await apiFetch(`/api/tickets/${ticketId}/status`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      setActionNotice(`Ticket updated to ${status}.`);
      await loadData();
    }
  };

  const handleAssignVendor = async (ticketId: string, vendorId: string) => {
    if (!vendorId) return;
    const res = await apiFetch(`/api/tickets/${ticketId}/assign`, {
      method: "POST",
      body: JSON.stringify({ vendor_id: vendorId }),
    });
    if (res.ok) {
      setActionNotice("Contractor assigned to ticket.");
      await loadData();
    }
  };

  const handleReviewApproval = async (approvalId: string, action: "approved" | "rejected") => {
    const res = await apiFetch(`/api/approvals/${approvalId}/review`, {
      method: "POST",
      body: JSON.stringify({
        action,
        reviewed_by: user?.full_name || "Property Manager",
        notes: `${action} from Manager Hub`,
      }),
    });
    if (res.ok) {
      setActionNotice(`Approval ${action}.`);
      await loadData();
    }
  };

  const handleSimulateRepair = async () => {
    setSimulatingRepair(true);
    try {
      const res = await apiFetch("/api/approvals/simulate", { method: "POST" });
      if (res.ok) {
        setActionNotice("Created simulated high-cost maintenance approval request.");
        await loadData();
      }
    } finally {
      setSimulatingRepair(false);
    }
  };

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
        Verifying manager session...
      </div>
    );
  }

  if (unauthorized) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div className="card" style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ margin: "0 0 8px 0", fontSize: 18 }}>Access Restricted</h1>
          <p style={{ margin: "0 0 16px 0", color: "#475569", fontSize: 13 }}>
            This workspace is for Property Managers and Administrators.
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
  const openTickets = tickets.filter((t) => t.status !== "resolved" && t.status !== "closed");

  const navItems: NavItem[] = [
    { id: "overview", label: "Overview", icon: <IconActivity size={16} />, section: "Operations" },
    { id: "properties", label: "Properties & Units", icon: <IconBuilding size={16} />, badge: properties.length, section: "Operations" },
    { id: "tenants", label: "Residents & Leases", icon: <IconUsers size={16} />, badge: tenants.length, section: "Operations" },
    { id: "ledger", label: "Rent & Ledger", icon: <IconCreditCard size={16} />, section: "Operations" },
    {
      id: "maintenance",
      label: "Maintenance",
      icon: <IconWrench size={16} />,
      badge: openTickets.length,
      badgeTone: openTickets.length > 0 ? "warning" : "default",
      section: "Operations",
    },
    {
      id: "approvals",
      label: "Safety Approvals",
      icon: <IconShield size={16} />,
      badge: pendingApprovals.length,
      badgeTone: pendingApprovals.length > 0 ? "danger" : "default",
      section: "Governance",
    },
    { id: "orchestration", label: "Orchestration", icon: <IconWorkflow size={16} />, badge: workflows.length, section: "Multi-Agent System" },
    { id: "agents", label: "Agent Team", icon: <IconBot size={16} />, badge: agents.length, section: "Multi-Agent System" },
  ];

  const filteredVisits = propertyVisits.filter((v) => {
    if (visitStatusFilter === "pending") return v.status === "scheduled" || v.status === "confirmed";
    if (visitStatusFilter === "completed") return v.status === "completed" || v.status === "cancelled";
    return true;
  });

  const filteredRooms = propertyRooms.filter((r) => {
    const matchesSearch = !unitSearch || String(r.room_number).toLowerCase().includes(unitSearch.toLowerCase());
    if (!matchesSearch) return false;
    if (unitStatusFilter === "all") return true;
    return (r.beds || []).some((b: any) => b.status === unitStatusFilter);
  });

  return (
    <AppShell
      title="Property Manager Workspace"
      subtitle="Portfolio operations, resident leases, maintenance triage, and multi-agent coordination"
      workspaceLabel="Manager Hub"
      user={user}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as ManagerTab)}
      onLogout={logout}
      onEditProfile={() => setProfileModalOpen(true)}
      headerActions={
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={() => setLeaseModalOpen(true)} className="btn-primary">
            Assign Lease
          </button>
          <button type="button" onClick={loadData} className="btn-secondary">
            <IconRefresh size={14} />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {errorMsg && (
        <div role="alert" style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: 13 }}>
          <IconAlert size={15} /> {errorMsg}
        </div>
      )}
      {actionNotice && (
        <div role="status" style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#15803d", fontSize: 13 }}>
          {actionNotice}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid-kpi" style={{ marginBottom: 20 }}>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Occupancy</div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {metrics?.occupancy?.occupancy_rate_percent ?? 0}%
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {metrics?.occupancy?.occupied_beds ?? 0} / {metrics?.occupancy?.total_beds ?? 0} beds occupied
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Collections</div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            ₹{Number(metrics?.financials?.total_collected ?? 0).toLocaleString()}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            ₹{Number(metrics?.financials?.total_outstanding ?? 0).toLocaleString()} outstanding
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Open Tickets</div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {openTickets.length}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {vendors.length} active contractors
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>Safety Approvals</div>
          <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: pendingApprovals.length > 0 ? "#b45309" : "#0f172a" }}>
            {pendingApprovals.length}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Pending manager review
          </div>
        </div>
      </div>

      {loadingData ? (
        <div className="card" style={{ padding: 40, textAlign: "center", color: "#64748b" }}>
          Loading property operations...
        </div>
      ) : (
        <>
          {activeTab === "overview" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Scheduled Property Tours ({filteredVisits.length})</h2>
                  <p style={{ margin: "2px 0 0 0", fontSize: 12, color: "#64748b" }}>
                    Prospective resident visits coordinated by the Lead &amp; Leasing Agent.
                  </p>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {(["all", "pending", "completed"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setVisitStatusFilter(f)}
                      className={visitStatusFilter === f ? "btn-primary" : "btn-secondary"}
                      style={{ padding: "5px 10px", fontSize: 12, textTransform: "capitalize" }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {filteredVisits.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                  No scheduled visits in this filter.
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Lead</th>
                        <th>Property</th>
                        <th>Scheduled Time</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredVisits.map((v) => (
                        <tr key={v.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{v.lead_name || "Prospect"}</div>
                            <div style={{ fontSize: 11, color: "#64748b" }}>{v.lead_phone || v.lead_email}</div>
                          </td>
                          <td>{v.property_name || "Property"}</td>
                          <td className="tabular-nums">{new Date(v.scheduled_time).toLocaleString()}</td>
                          <td>
                            <span className={`badge ${v.status === "completed" ? "badge-success" : v.status === "cancelled" ? "badge-danger" : "badge-warning"}`}>
                              {v.status}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 6 }}>
                              {v.status === "scheduled" && (
                                <button
                                  type="button"
                                  disabled={updatingVisitId === v.id}
                                  onClick={() => handleVisitStatus(v.id, "confirmed")}
                                  className="btn-secondary"
                                  style={{ padding: "4px 8px", fontSize: 12 }}
                                >
                                  Confirm
                                </button>
                              )}
                              {(v.status === "scheduled" || v.status === "confirmed") && (
                                <button
                                  type="button"
                                  disabled={updatingVisitId === v.id}
                                  onClick={() => handleVisitStatus(v.id, "completed")}
                                  className="btn-primary"
                                  style={{ padding: "4px 8px", fontSize: 12 }}
                                >
                                  Complete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === "properties" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {properties.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProp(p)}
                    className={selectedProp?.id === p.id ? "btn-primary" : "btn-secondary"}
                  >
                    {p.name} ({p.available_beds}/{p.total_beds} free)
                  </button>
                ))}
              </div>

              {selectedProp && (
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{selectedProp.name} — Units</h2>
                      <div style={{ fontSize: 12, color: "#64748b" }}>{selectedProp.address}, {selectedProp.city}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <input
                        type="text"
                        placeholder="Search room..."
                        value={unitSearch}
                        onChange={(e) => setUnitSearch(e.target.value)}
                        style={{ width: 150 }}
                      />
                      <select
                        value={unitStatusFilter}
                        onChange={(e) => setUnitStatusFilter(e.target.value as any)}
                        style={{ width: 140 }}
                      >
                        <option value="all">All statuses</option>
                        <option value="available">Available</option>
                        <option value="occupied">Occupied</option>
                        <option value="maintenance">Maintenance</option>
                      </select>
                      <button type="button" onClick={() => setAddRoomOpen(true)} className="btn-primary">
                        Add Room
                      </button>
                    </div>
                  </div>

                  {loadingRooms ? (
                    <div style={{ padding: 24, textAlign: "center", color: "#64748b" }}>Loading rooms...</div>
                  ) : filteredRooms.length === 0 ? (
                    <div style={{ padding: 24, textAlign: "center", color: "#64748b" }}>No rooms match this filter.</div>
                  ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
                      {filteredRooms.map((rm) => (
                        <div key={rm.id} style={{ padding: 14, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                            <strong>Room {rm.room_number}</strong>
                            <span className="badge badge-neutral">{rm.room_type} · ₹{Number(rm.base_rent).toLocaleString()}</span>
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
                            {(rm.beds || []).map((b: any) => (
                              <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, padding: "6px 8px", background: "#f8fafc", borderRadius: 6 }}>
                                <span>Bed {b.bed_label}</span>
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <span className={`badge ${b.status === "available" ? "badge-success" : b.status === "occupied" ? "badge-neutral" : "badge-warning"}`} style={{ fontSize: 11 }}>
                                    {b.status}
                                  </span>
                                  {b.status !== "occupied" && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleBedStatus(b.id, b.status)}
                                      className="btn-secondary"
                                      style={{ padding: "2px 6px", fontSize: 11 }}
                                    >
                                      Toggle
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setAddBedRoom(rm);
                              setNewBed({ bed_label: `Bed ${String.fromCharCode(65 + (rm.beds?.length || 0))}`, monthly_rent: rm.base_rent || 14000 });
                            }}
                            className="btn-secondary"
                            style={{ width: "100%", fontSize: 12, padding: "5px 8px" }}
                          >
                            Add Bed
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === "tenants" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Residents ({tenants.length})</h2>
                <button type="button" onClick={() => setLeaseModalOpen(true)} className="btn-primary">
                  Onboard Resident
                </button>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Resident</th>
                      <th>Phone</th>
                      <th>Room / Bed</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tenants.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{t.full_name}</div>
                          <div style={{ fontSize: 12, color: "#64748b" }}>{t.email}</div>
                        </td>
                        <td>{t.phone || "—"}</td>
                        <td>{t.room_number ? `Room ${t.room_number} (${t.bed_label || ""})` : "Unallocated"}</td>
                        <td>
                          <span className={`badge ${t.status === "active" ? "badge-success" : t.status === "notice" ? "badge-warning" : "badge-neutral"}`}>
                            {t.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "ledger" && (
            <div className="card">
              <h2 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Rent Ledger ({rentRecords.length})</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Resident</th>
                      <th>Month</th>
                      <th>Due</th>
                      <th>Balance</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rentRecords.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{r.tenant_name}</div>
                          <div style={{ fontSize: 11, color: "#64748b" }}>Room {r.room_number}</div>
                        </td>
                        <td>{r.billing_month}</td>
                        <td className="tabular-nums">₹{Number(r.amount_due).toLocaleString()}</td>
                        <td className="tabular-nums">₹{Number(r.balance_remaining).toLocaleString()}</td>
                        <td>
                          <span className={`badge ${r.status === "paid" ? "badge-success" : r.status === "overdue" ? "badge-danger" : "badge-warning"}`}>
                            {r.status}
                          </span>
                        </td>
                        <td>
                          {r.status !== "paid" && (
                            <div style={{ display: "flex", gap: 6 }}>
                              <button
                                type="button"
                                disabled={payingRecordId === r.id}
                                onClick={() => handleMarkPaid(r.id, r.balance_remaining)}
                                className="btn-primary"
                                style={{ padding: "4px 8px", fontSize: 12 }}
                              >
                                Mark Paid
                              </button>
                              <button
                                type="button"
                                disabled={sendingReminderId === r.id || sentReminders[r.id]}
                                onClick={() => handleSendReminder(r)}
                                className="btn-secondary"
                                style={{ padding: "4px 8px", fontSize: 12 }}
                              >
                                {sentReminders[r.id] ? "Reminded" : "Remind"}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "maintenance" && (
            <div className="card">
              <h2 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Maintenance Tickets ({tickets.length})</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Issue</th>
                      <th>Category</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>Contractor</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((tk) => (
                      <tr key={tk.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{tk.title}</div>
                          <div style={{ fontSize: 11, color: "#64748b" }}>{tk.description}</div>
                        </td>
                        <td>{tk.category}</td>
                        <td>
                          <span className={`badge ${tk.severity === "High" || tk.severity === "Emergency" ? "badge-danger" : "badge-neutral"}`}>
                            {tk.severity}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${tk.status === "resolved" ? "badge-success" : "badge-warning"}`}>
                            {tk.status}
                          </span>
                        </td>
                        <td>
                          <select
                            value={tk.vendor_id || ""}
                            onChange={(e) => handleAssignVendor(tk.id, e.target.value)}
                            style={{ width: 160 }}
                          >
                            <option value="">Assign vendor...</option>
                            {vendors.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name} ({v.category})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          {tk.status !== "resolved" && (
                            <button
                              type="button"
                              onClick={() => handleTicketStatus(tk.id, "resolved")}
                              className="btn-secondary"
                              style={{ padding: "4px 8px", fontSize: 12 }}
                            >
                              Resolve
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "approvals" && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Human-in-the-Loop Approvals ({approvals.length})</h2>
                <button type="button" disabled={simulatingRepair} onClick={handleSimulateRepair} className="btn-secondary">
                  {simulatingRepair ? "Simulating..." : "Simulate High-Cost Repair"}
                </button>
              </div>
              {approvals.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>No approvals in queue.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {approvals.map((app) => (
                    <div key={app.id} style={{ padding: 14, border: "1px solid #e2e8f0", borderRadius: 8, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <strong>{app.action_type.replace(/_/g, " ")}</strong>
                          <span className={`badge ${app.status === "approved" ? "badge-success" : app.status === "rejected" ? "badge-danger" : "badge-warning"}`}>
                            {app.status}
                          </span>
                          <span className="badge badge-neutral tabular-nums">₹{Number(app.estimated_cost || 0).toLocaleString()}</span>
                        </div>
                        <div style={{ fontSize: 13, color: "#475569", marginTop: 4 }}>{app.description}</div>
                      </div>
                      {app.status === "pending" && (
                        <div style={{ display: "flex", gap: 8 }}>
                          <button type="button" onClick={() => handleReviewApproval(app.id, "approved")} className="btn-primary">
                            Approve
                          </button>
                          <button type="button" onClick={() => handleReviewApproval(app.id, "rejected")} className="btn-danger">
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

          {activeTab === "orchestration" && (
            <OrchestrationView
              workflows={workflows}
              initialWorkflowId={selectedWorkflowId}
              canDispatch={true}
              canApprove={true}
              onWorkflowsChanged={loadData}
            />
          )}

          {activeTab === "agents" && (
            <AgentDirectory
              agents={agents}
              onRefresh={loadData}
              onSelectWorkflow={(wfId) => {
                setSelectedWorkflowId(wfId);
                setActiveTab("orchestration");
              }}
            />
          )}
        </>
      )}

      {/* Quick Lease Modal */}
      {leaseModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Assign Lease">
          <div className="modal-content">
            <h3 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Onboard Resident &amp; Assign Lease</h3>
            <form onSubmit={handleCreateQuickLease} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {errorMsg && <div role="alert" style={{ color: "#b91c1c", fontSize: 13 }}>{errorMsg}</div>}
              <p style={{ margin: 0, fontSize: 13 }}>Available beds at {selectedProp?.name || "the selected property"}</p>
              <input type="text" required placeholder="Resident full name" value={newLease.full_name} onChange={(e) => setNewLease({ ...newLease, full_name: e.target.value })} />
              <input type="email" required placeholder="Resident email" value={newLease.email} onChange={(e) => setNewLease({ ...newLease, email: e.target.value })} />
              <input type="text" required placeholder="Phone number" value={newLease.phone} onChange={(e) => setNewLease({ ...newLease, phone: e.target.value })} />
              <select required value={newLease.bed_id} onChange={(e) => setNewLease({ ...newLease, bed_id: e.target.value })}>
                <option value="">Select available bed...</option>
                {availableBeds.map((b) => (
                  <option key={b.id} value={b.id}>
                    Room {b.room_number} ({b.room_type}) — Bed {b.bed_label} (₹{Number(b.monthly_rent).toLocaleString()})
                  </option>
                ))}
              </select>
              <div className="grid-2">
                <input type="number" required min={0} placeholder="Monthly rent" value={newLease.monthly_rent} onChange={(e) => setNewLease({ ...newLease, monthly_rent: Number(e.target.value) })} />
                <input type="number" required min={0} placeholder="Security deposit" value={newLease.security_deposit} onChange={(e) => setNewLease({ ...newLease, security_deposit: Number(e.target.value) })} />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setLeaseModalOpen(false)} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={creatingLease} className="btn-primary">{creatingLease ? "Creating..." : "Create Lease"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Room Modal */}
      {addRoomOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add Room">
          <div className="modal-content">
            <h3 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Add Room to {selectedProp?.name}</h3>
            <form onSubmit={handleAddRoom} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input type="text" required placeholder="Room number (e.g. 301)" value={newRoom.room_number} onChange={(e) => setNewRoom({ ...newRoom, room_number: e.target.value })} />
              <div className="grid-2">
                <input type="number" required min={1} placeholder="Floor" value={newRoom.floor_number} onChange={(e) => setNewRoom({ ...newRoom, floor_number: Number(e.target.value) })} />
                <select value={newRoom.room_type} onChange={(e) => setNewRoom({ ...newRoom, room_type: e.target.value })}>
                  <option value="Single">Single</option>
                  <option value="Double">Double</option>
                  <option value="Triple">Triple</option>
                </select>
              </div>
              <input type="number" required placeholder="Base monthly rent" value={newRoom.base_rent} onChange={(e) => setNewRoom({ ...newRoom, base_rent: Number(e.target.value) })} />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setAddRoomOpen(false)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Add Room</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Bed Modal */}
      {addBedRoom && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add Bed">
          <div className="modal-content">
            <h3 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Add Bed to Room {addBedRoom.room_number}</h3>
            <form onSubmit={handleAddBed} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input type="text" required placeholder="Bed label (e.g. Bed B)" value={newBed.bed_label} onChange={(e) => setNewBed({ ...newBed, bed_label: e.target.value })} />
              <input type="number" required placeholder="Monthly rent" value={newBed.monthly_rent} onChange={(e) => setNewBed({ ...newBed, monthly_rent: Number(e.target.value) })} />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setAddBedRoom(null)} className="btn-secondary">Cancel</button>
                <button type="submit" className="btn-primary">Add Bed</button>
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
        roleContext="property_manager"
        userEmail={user.email}
        initialGreeting="Manager Assistant ready. Ask about occupancy, overdue rent, maintenance tickets, or room availability."
        suggestions={[
          "Assess portfolio occupancy and 30-day downtime loss",
          "Audit overdue rent payments",
          "Evaluate active maintenance tickets",
        ]}
        onActionCompleted={loadData}
      />
    </AppShell>
  );
}
