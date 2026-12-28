"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import PaymentGatewayModal from "../components/PaymentGatewayModal";
import ProfileEditModal from "../components/ProfileEditModal";
import { AppShell, NavItem } from "../components/AppShell";
import { ChatCopilotPanel } from "../components/ChatCopilotPanel";
import {
  IconAlert,
  IconBuilding,
  IconCalendar,
  IconCheck,
  IconCreditCard,
  IconHome,
  IconRefresh,
  IconWrench,
} from "../components/Icons";
import { apiFetch } from "../lib/api";
import { routeForRole, useAuth } from "../lib/useAuth";

type ResidentTab = "find_flat" | "room" | "rent" | "tickets" | "moveout";

export default function ResidentPortalPage() {
  const { user, setUser, loading: authLoading, unauthorized, logout } = useAuth(["tenant", "admin", "property_manager"]);

  const [profile, setProfile] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<ResidentTab>("room");
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");

  // Modals
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [selectedRentRecord, setSelectedRentRecord] = useState<any>(null);

  // Room finder
  const [searchCity, setSearchCity] = useState("Bengaluru");
  const [searchBudget, setSearchBudget] = useState(20000);
  const [availableRooms, setAvailableRooms] = useState<any[]>([]);
  const [searchingRooms, setSearchingRooms] = useState(false);
  const [bookingBedId, setBookingBedId] = useState<string | null>(null);

  // Ticket form
  const [ticketForm, setTicketForm] = useState({
    title: "",
    category: "Plumbing",
    priority: "Medium",
    description: "",
  });
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Move-out form
  const [moveOutDate, setMoveOutDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().split("T")[0];
  });
  const [upiId, setUpiId] = useState("");
  const [moveOutReason, setMoveOutReason] = useState("Relocating for work");
  const [submittingMoveOut, setSubmittingMoveOut] = useState(false);

  const loadProfile = useCallback(async () => {
    setErrorMsg("");
    try {
      const res = await apiFetch("/api/resident/profile");
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Unable to load resident profile.");
      }
      const data = await res.json();
      setProfile(data);
      if (!data.has_active_lease) {
        setActiveTab("find_flat");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to load resident data.");
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  const searchAvailableRooms = useCallback(async () => {
    setSearchingRooms(true);
    try {
      const res = await apiFetch(
        `/api/resident/available-rooms?location=${encodeURIComponent(searchCity)}&budget=${searchBudget}`
      );
      if (res.ok) {
        const data = await res.json();
        setAvailableRooms(data.matches || []);
      }
    } finally {
      setSearchingRooms(false);
    }
  }, [searchCity, searchBudget]);

  useEffect(() => {
    if (!authLoading && user && !unauthorized) {
      loadProfile();
    }
  }, [authLoading, user, unauthorized, loadProfile]);

  useEffect(() => {
    if (!authLoading && user && profile && !profile.has_active_lease) {
      searchAvailableRooms();
    }
  }, [authLoading, user, profile?.has_active_lease, searchAvailableRooms]);

  const handleBookBed = async (bedId: string) => {
    if (bookingBedId) return;
    setBookingBedId(bedId);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await apiFetch("/api/resident/book-room", {
        method: "POST",
        body: JSON.stringify({ bed_id: bedId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Booking failed.");
      setNoticeMsg(data.message || "Room allocated successfully.");
      await loadProfile();
      setActiveTab("room");
    } catch (err: any) {
      setErrorMsg(err.message || "Unable to book room.");
    } finally {
      setBookingBedId(null);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTicket) return;
    setSubmittingTicket(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await apiFetch("/api/resident/tickets", {
        method: "POST",
        body: JSON.stringify(ticketForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not submit ticket.");
      setNoticeMsg("Maintenance ticket submitted.");
      setTicketForm({ title: "", category: "Plumbing", priority: "Medium", description: "" });
      await loadProfile();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to submit ticket.");
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleSubmitMoveOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingMoveOut) return;
    setSubmittingMoveOut(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await apiFetch("/api/resident/moveout", {
        method: "POST",
        body: JSON.stringify({
          move_out_date: moveOutDate,
          upi_id: upiId.trim() || undefined,
          reason: moveOutReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Move-out notice failed.");
      setNoticeMsg(data.message || "15-day move-out notice registered.");
      await loadProfile();
    } catch (err: any) {
      setErrorMsg(err.message || "Unable to submit move-out notice.");
    } finally {
      setSubmittingMoveOut(false);
    }
  };

  if (authLoading || loadingProfile) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
        Loading your resident workspace...
      </div>
    );
  }

  if (unauthorized) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div className="card" style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ margin: "0 0 8px 0", fontSize: 18 }}>Access Restricted</h1>
          <p style={{ margin: "0 0 16px 0", color: "#475569", fontSize: 13 }}>
            This portal is for residents.
          </p>
          <Link href={routeForRole(user?.role)} className="btn-primary" style={{ textDecoration: "none" }}>
            Go to your workspace
          </Link>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const hasActiveLease = Boolean(profile?.has_active_lease);
  const rentRecords = profile?.rent_records || [];
  const tickets = profile?.tickets || [];
  const unpaidRent = rentRecords.filter((r: any) => r.status !== "paid");

  const navItems: NavItem[] = hasActiveLease
    ? [
        { id: "room", label: "My Room & Lease", icon: <IconHome size={16} />, section: "Residency" },
        {
          id: "rent",
          label: "Rent & Payments",
          icon: <IconCreditCard size={16} />,
          badge: unpaidRent.length,
          badgeTone: unpaidRent.length > 0 ? "warning" : "default",
          section: "Residency",
        },
        { id: "tickets", label: "Maintenance", icon: <IconWrench size={16} />, badge: tickets.length, section: "Residency" },
        { id: "moveout", label: "Move-Out Notice", icon: <IconCalendar size={16} />, section: "Residency" },
      ]
    : [
        { id: "find_flat", label: "Find & Book Room", icon: <IconBuilding size={16} />, section: "Onboarding" },
        { id: "tickets", label: "Maintenance", icon: <IconWrench size={16} />, section: "Support" },
      ];

  return (
    <AppShell
      title="Resident Workspace"
      subtitle={
        hasActiveLease
          ? `${profile?.property?.name || "Property"} · Room ${profile?.room?.room_number || "N/A"}`
          : "Browse available rooms and complete your residency onboarding"
      }
      workspaceLabel="Resident Hub"
      user={user}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as ResidentTab)}
      onLogout={logout}
      onEditProfile={() => setProfileModalOpen(true)}
      headerActions={
        <button type="button" onClick={loadProfile} className="btn-secondary">
          <IconRefresh size={14} />
          <span>Refresh</span>
        </button>
      }
    >
      {errorMsg && (
        <div role="alert" style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: 13 }}>
          <IconAlert size={15} /> {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div role="status" style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#15803d", fontSize: 13 }}>
          <IconCheck size={15} /> {noticeMsg}
        </div>
      )}

      {!hasActiveLease && activeTab === "find_flat" && (
        <div className="card">
          <h2 style={{ margin: "0 0 6px 0", fontSize: 16, fontWeight: 700 }}>Find &amp; Book an Available Bed</h2>
          <p style={{ margin: "0 0 14px 0", fontSize: 13, color: "#64748b" }}>
            Matched live by the Lead &amp; Leasing Agent based on your budget and preferred city.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
            <input
              type="text"
              value={searchCity}
              onChange={(e) => setSearchCity(e.target.value)}
              placeholder="City (e.g. Bengaluru, Pune)"
              style={{ flex: "1 1 200px" }}
            />
            <input
              type="number"
              value={searchBudget}
              onChange={(e) => setSearchBudget(Number(e.target.value))}
              placeholder="Max monthly rent"
              style={{ flex: "0 1 180px" }}
            />
            <button type="button" onClick={searchAvailableRooms} disabled={searchingRooms} className="btn-primary">
              {searchingRooms ? "Searching..." : "Search Rooms"}
            </button>
          </div>

          {availableRooms.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              No available beds match your current filters. Try increasing your budget.
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
              {availableRooms.map((m) => (
                <div key={m.bed_id} style={{ padding: 14, border: "1px solid #e2e8f0", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 14 }}>{m.property_name}</strong>
                    <span className="badge badge-success">{m.match_score}% match</span>
                  </div>
                  <div style={{ fontSize: 12, color: "#475569" }}>
                    Room {m.room_number} ({m.room_type}) · Bed {m.bed_label}
                  </div>
                  <div className="tabular-nums" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                    ₹{Number(m.monthly_rent).toLocaleString()}/mo
                  </div>
                  <button
                    type="button"
                    disabled={bookingBedId === m.bed_id}
                    onClick={() => handleBookBed(m.bed_id)}
                    className="btn-primary"
                  >
                    {bookingBedId === m.bed_id ? "Allocating..." : "Book This Bed"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {hasActiveLease && activeTab === "room" && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Active Room Allocation</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Property</span>
                <strong>{profile.property?.name}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Room &amp; Bed</span>
                <strong>Room {profile.room?.room_number} ({profile.room?.room_type}) · {profile.bed?.bed_label}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Monthly Rent</span>
                <strong className="tabular-nums">₹{Number(profile.lease?.monthly_rent || 0).toLocaleString()}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Security Deposit</span>
                <strong className="tabular-nums">₹{Number(profile.lease?.security_deposit || 0).toLocaleString()}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#64748b" }}>Lease Status</span>
                <span className={`badge ${profile.lease?.status === "active" ? "badge-success" : "badge-warning"}`}>
                  {profile.lease?.status}
                </span>
              </div>
            </div>
          </div>

          <div className="card">
            <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>House Rules &amp; Amenities</h2>
            <p style={{ margin: "0 0 12px 0", fontSize: 13, color: "#475569", lineHeight: 1.55 }}>
              {profile.property?.rules_summary || "Standard co-living house rules apply. Quiet hours after 10:00 PM."}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {(profile.property?.amenities || []).map((a: string) => (
                <span key={a} className="badge badge-neutral">{a}</span>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === "rent" && (
        <div className="card">
          <h2 style={{ margin: "0 0 14px 0", fontSize: 16, fontWeight: 700 }}>Rent Invoices ({rentRecords.length})</h2>
          {rentRecords.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>No rent invoices yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Billing Month</th>
                    <th>Due Date</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rentRecords.map((r: any) => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 600 }}>{r.billing_month}</td>
                      <td>{r.due_date}</td>
                      <td className="tabular-nums">₹{Number(r.amount_due).toLocaleString()}</td>
                      <td>
                        <span className={`badge ${r.status === "paid" ? "badge-success" : r.status === "overdue" ? "badge-danger" : "badge-warning"}`}>
                          {r.status}
                        </span>
                      </td>
                      <td>
                        {r.status !== "paid" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRentRecord(r);
                              setPayModalOpen(true);
                            }}
                            className="btn-primary"
                            style={{ padding: "5px 10px", fontSize: 12 }}
                          >
                            Pay Now
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === "tickets" && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Report Maintenance Issue</h2>
            <form onSubmit={handleCreateTicket} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="text"
                required
                placeholder="Short title (e.g. Bathroom tap leaking)"
                value={ticketForm.title}
                onChange={(e) => setTicketForm({ ...ticketForm, title: e.target.value })}
              />
              <div className="grid-2">
                <select value={ticketForm.category} onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}>
                  <option value="Plumbing">Plumbing</option>
                  <option value="Electrical">Electrical</option>
                  <option value="Appliance">Appliance</option>
                  <option value="Cleaning">Cleaning</option>
                </select>
                <select value={ticketForm.priority} onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })}>
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                </select>
              </div>
              <textarea
                rows={3}
                required
                placeholder="Describe the issue..."
                value={ticketForm.description}
                onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
              />
              <button type="submit" disabled={submittingTicket} className="btn-primary">
                {submittingTicket ? "Submitting..." : "Submit Ticket"}
              </button>
            </form>
          </div>

          <div className="card">
            <h2 style={{ margin: "0 0 12px 0", fontSize: 16, fontWeight: 700 }}>Your Tickets ({tickets.length})</h2>
            {tickets.length === 0 ? (
              <div style={{ fontSize: 13, color: "#64748b" }}>No maintenance tickets submitted.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {tickets.map((tk: any) => (
                  <div key={tk.id} style={{ padding: 10, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 13 }}>{tk.title}</strong>
                      <span className={`badge ${tk.status === "resolved" ? "badge-success" : "badge-warning"}`}>
                        {tk.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                      {tk.category} · {tk.severity || tk.priority}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "moveout" && (
        <div className="card" style={{ maxWidth: 560 }}>
          <h2 style={{ margin: "0 0 6px 0", fontSize: 16, fontWeight: 700 }}>Submit 15-Day Move-Out Notice</h2>
          <p style={{ margin: "0 0 14px 0", fontSize: 13, color: "#64748b" }}>
            Registering a move-out notice updates your lease status and schedules room turnover inspection and deposit settlement.
          </p>
          <form onSubmit={handleSubmitMoveOut} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label htmlFor="mo-date" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Expected move-out date
              </label>
              <input id="mo-date" type="date" required value={moveOutDate} onChange={(e) => setMoveOutDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="mo-upi" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                UPI ID for deposit refund (optional)
              </label>
              <input id="mo-upi" type="text" placeholder="name@okicici" value={upiId} onChange={(e) => setUpiId(e.target.value)} />
            </div>
            <div>
              <label htmlFor="mo-reason" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Reason
              </label>
              <input id="mo-reason" type="text" value={moveOutReason} onChange={(e) => setMoveOutReason(e.target.value)} />
            </div>
            <button type="submit" disabled={submittingMoveOut} className="btn-primary">
              {submittingMoveOut ? "Submitting notice..." : "Register 15-Day Move-Out Notice"}
            </button>
          </form>
        </div>
      )}

      {payModalOpen && selectedRentRecord && (
        <PaymentGatewayModal
          isOpen={payModalOpen}
          onClose={() => setPayModalOpen(false)}
          amount={Number(selectedRentRecord.amount_due || 14000)}
          billingMonth={selectedRentRecord.billing_month || "Current"}
          residentEmail={user.email}
          residentName={user.full_name}
          invoiceId={selectedRentRecord.id}
          onSuccess={() => {
            setPayModalOpen(false);
            loadProfile();
          }}
        />
      )}

      <ProfileEditModal
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        currentUser={user}
        onProfileUpdated={(updated) => setUser(updated)}
      />

      <ChatCopilotPanel
        roleContext="tenant"
        userEmail={user.email}
        tenantId={profile?.tenant?.id}
        initialGreeting="Resident Assistant ready. Ask about Wi-Fi, mess timings, house rules, rent status, or available rooms."
        suggestions={[
          "What is the Wi-Fi password and mess schedule?",
          "Show available double sharing rooms in Bengaluru",
          "What are the curfew and visitor rules?",
        ]}
        onActionCompleted={loadProfile}
      />
    </AppShell>
  );
}
