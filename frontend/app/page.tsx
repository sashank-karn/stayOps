"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, AuthUser, getStoredUser, logoutSession } from "./lib/api";
import { routeForRole } from "./lib/useAuth";
import {
  IconActivity,
  IconArrowRight,
  IconCheck,
  IconShield,
  IconWorkflow,
  StayOpsMark,
} from "./components/Icons";

type PreviewScenario = "move_out" | "maintenance";

export default function LandingPage() {
  const [metrics, setMetrics] = useState<any>(null);
  const [integrations, setIntegrations] = useState<any>(null);
  const [properties, setProperties] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>("orchestrator");
  const [previewScenario, setPreviewScenario] = useState<PreviewScenario>("move_out");
  const [loading, setLoading] = useState(true);
  const [loggedInUser, setLoggedInUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    setLoggedInUser(getStoredUser());
    async function loadPublicOverview() {
      try {
        const [mRes, iRes, pRes, aRes] = await Promise.all([
          apiFetch("/api/dashboard/metrics").then((r) => (r.ok ? r.json() : null)),
          apiFetch("/api/integrations/status").then((r) => (r.ok ? r.json() : null)),
          apiFetch("/api/properties").then((r) => (r.ok ? r.json() : [])),
          apiFetch("/api/agents").then((r) => (r.ok ? r.json() : [])),
        ]);
        setMetrics(mRes);
        setIntegrations(iRes);
        setProperties(Array.isArray(pRes) ? pRes : []);
        const agentList = Array.isArray(aRes) ? aRes : [];
        setAgents(agentList);
        if (agentList.length > 0) setSelectedAgentId(agentList[0].id);
      } catch {
        // Non-blocking on public overview
      } finally {
        setLoading(false);
      }
    }
    loadPublicOverview();
  }, []);

  const handleLogout = async () => {
    await logoutSession();
    setLoggedInUser(null);
  };

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  return (
    <div style={{ minHeight: "100vh", background: "#f6f5f1", color: "#161615" }}>
      {/* Top Navigation */}
      <header
        style={{
          background: "#f6f5f1",
          borderBottom: "1px solid #e2dfd7",
          position: "sticky",
          top: 0,
          zIndex: 50,
        }}
      >
        <div
          style={{
            maxWidth: 1240,
            margin: "0 auto",
            height: 56,
            padding: "0 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <StayOpsMark size={24} />
            <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: "-0.02em", color: "#161615" }}>
              StayOps
            </span>
            <span style={{ color: "#cfc9bd", fontSize: 14 }}>/</span>
            <span style={{ fontSize: 12, color: "#716e66", fontWeight: 500 }}>Multi-Agent Operations</span>
          </div>

          <nav aria-label="Primary" style={{ display: "flex", alignItems: "center", gap: 22 }}>
            <a
              href="#orchestration"
              style={{ textDecoration: "none", fontSize: 13, fontWeight: 500, color: "#52504a" }}
            >
              Orchestration
            </a>
            <a
              href="#roster"
              style={{ textDecoration: "none", fontSize: 13, fontWeight: 500, color: "#52504a" }}
            >
              Agent Team
            </a>
            <a
              href="#portfolio"
              style={{ textDecoration: "none", fontSize: 13, fontWeight: 500, color: "#52504a" }}
            >
              Portfolio
            </a>

            {loggedInUser ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Link
                  href={routeForRole(loggedInUser.role)}
                  className="btn-primary"
                  style={{ textDecoration: "none", padding: "6px 12px" }}
                >
                  <span>Open Console</span>
                  <IconArrowRight size={13} />
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="btn-secondary"
                  style={{ padding: "6px 10px" }}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <Link
                href="/login"
                className="btn-primary"
                style={{ textDecoration: "none", padding: "6px 14px" }}
              >
                <span>Sign in</span>
                <IconArrowRight size={13} />
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px" }}>
        {/* Product-Led Asymmetric Hero */}
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(300px, 0.92fr) minmax(340px, 1.18fr)",
            gap: 40,
            alignItems: "center",
            padding: "48px 0 52px 0",
            borderBottom: "1px solid #e2dfd7",
          }}
          className="hero-split"
        >
          {/* Left: Editorial Copy */}
          <div>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "#0f5c4d",
                marginBottom: 14,
              }}
            >
              <IconWorkflow size={13} />
              <span>Observable Multi-Agent Workspace</span>
            </div>

            <h1
              style={{
                margin: "0 0 16px 0",
                fontSize: "clamp(28px, 3.4vw, 42px)",
                fontWeight: 600,
                lineHeight: 1.12,
                letterSpacing: "-0.028em",
                color: "#161615",
              }}
            >
              Coordinated AI agents with inspectable execution and human gates.
            </h1>

            <p
              style={{
                margin: "0 0 24px 0",
                fontSize: 15,
                lineHeight: 1.6,
                color: "#52504a",
                maxWidth: 480,
              }}
            >
              StayOps routes residential and co-living operations across seven specialized agents. Every task
              decomposition, parallel handoff, and high-cost approval is persisted and verifiable before action is
              taken.
            </p>

            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 28 }}>
              <Link
                href={loggedInUser ? routeForRole(loggedInUser.role) : "/login"}
                className="btn-primary"
                style={{ textDecoration: "none", padding: "9px 16px" }}
              >
                <span>{loggedInUser ? "Open Workspace" : "Sign in to Workspace"}</span>
                <IconArrowRight size={14} />
              </Link>
              <a
                href="#orchestration"
                className="btn-secondary"
                style={{ textDecoration: "none", padding: "9px 16px" }}
              >
                Inspect Execution Model
              </a>
            </div>

            <div
              style={{
                borderTop: "1px solid #e2dfd7",
                paddingTop: 16,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                fontSize: 13,
                color: "#52504a",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#0f5c4d", display: "inline-flex" }}><IconCheck size={14} /></span>
                <span>Explicit <code>AgentMessage</code> contracts between Orchestrator and 6 domain specialists</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#0f5c4d", display: "inline-flex" }}><IconCheck size={14} /></span>
                <span>Parallel execution lanes paired with sequential dependency handoffs</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#0f5c4d", display: "inline-flex" }}><IconShield size={14} /></span>
                <span>Mandatory human-in-the-loop approval for repairs exceeding policy threshold</span>
              </div>
            </div>
          </div>

          {/* Right: Linear-inspired Dark-Framed Product Execution Window */}
          <div
            style={{
              background: "#141517",
              color: "#e6e5e0",
              border: "1px solid #26282c",
              borderRadius: 10,
              boxShadow: "0 18px 40px rgba(22, 22, 21, 0.14)",
              overflow: "hidden",
            }}
          >
            {/* Window Top Bar */}
            <div
              style={{
                background: "#1b1d20",
                borderBottom: "1px solid #26282c",
                padding: "10px 14px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    background: "#2ea043",
                    display: "inline-block",
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, color: "#f3f2ee" }}>
                  Orchestration Trace
                </span>
                <span
                  style={{
                    fontSize: 10,
                    padding: "1px 6px",
                    borderRadius: 4,
                    background: "#26282c",
                    color: "#9ca3af",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                >
                  SAMPLE WORKFLOW
                </span>
              </div>

              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  onClick={() => setPreviewScenario("move_out")}
                  style={{
                    padding: "3px 8px",
                    fontSize: 11,
                    fontWeight: 500,
                    borderRadius: 4,
                    border: "1px solid",
                    borderColor: previewScenario === "move_out" ? "#3b825f" : "#2e3136",
                    background: previewScenario === "move_out" ? "#162d25" : "transparent",
                    color: previewScenario === "move_out" ? "#7ee2b8" : "#9ca3af",
                  }}
                >
                  15-Day Move-Out
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewScenario("maintenance")}
                  style={{
                    padding: "3px 8px",
                    fontSize: 11,
                    fontWeight: 500,
                    borderRadius: 4,
                    border: "1px solid",
                    borderColor: previewScenario === "maintenance" ? "#3b825f" : "#2e3136",
                    background: previewScenario === "maintenance" ? "#162d25" : "transparent",
                    color: previewScenario === "maintenance" ? "#7ee2b8" : "#9ca3af",
                  }}
                >
                  Repair Approval Gate
                </button>
              </div>
            </div>

            {/* Trace Body */}
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              {previewScenario === "move_out" ? (
                <>
                  {/* Step 1 */}
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#1b1d20",
                      border: "1px solid #2a2d32",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#9ca3af" }}>
                        Step 1 · Sequential · <code>orchestrator → tenant_support</code>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                        Record 15-day move-out notice &amp; verify room occupancy
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#7ee2b8", fontWeight: 600 }}>Completed</span>
                  </div>

                  {/* Step 2 Parallel Lane */}
                  <div
                    style={{
                      padding: 10,
                      background: "#17191c",
                      border: "1px dashed #30343a",
                      borderRadius: 6,
                    }}
                  >
                    <div style={{ fontSize: 10, fontWeight: 600, color: "#9ca3af", marginBottom: 8, letterSpacing: "0.04em" }}>
                      STEP 2 · PARALLEL EXECUTION LANE
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <div style={{ padding: "8px 10px", background: "#1b1d20", border: "1px solid #2a2d32", borderRadius: 5 }}>
                        <div style={{ fontSize: 11, color: "#9ca3af" }}><code>vacancy_revenue</code></div>
                        <div style={{ fontSize: 12, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                          Calculate downtime loss &amp; match leads
                        </div>
                        <div style={{ fontSize: 10, color: "#7ee2b8", marginTop: 4 }}>Completed</div>
                      </div>
                      <div style={{ padding: "8px 10px", background: "#1b1d20", border: "1px solid #2a2d32", borderRadius: 5 }}>
                        <div style={{ fontSize: 11, color: "#9ca3af" }}><code>collections</code></div>
                        <div style={{ fontSize: 12, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                          Audit rent balance &amp; deposit settlement
                        </div>
                        <div style={{ fontSize: 10, color: "#7ee2b8", marginTop: 4 }}>Completed</div>
                      </div>
                    </div>
                  </div>

                  {/* Step 3 */}
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#1b1d20",
                      border: "1px solid #2a2d32",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#9ca3af" }}>
                        Step 3 · Sequential Handoff · <code>vacancy_revenue → leasing</code>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                        Prepare tour outreach for matched pipeline prospects
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#7ee2b8", fontWeight: 600 }}>Completed</span>
                  </div>

                  {/* Step 4 */}
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#1f1a12",
                      border: "1px solid #4a3818",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#e3b341" }}>
                        Step 4 · Human Approval Gate · <code>facilitator</code> verified
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                        Turnover inspection &amp; deposit release queued for manager sign-off
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#e3b341", fontWeight: 600 }}>Needs Approval</span>
                  </div>
                </>
              ) : (
                <>
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#1b1d20",
                      border: "1px solid #2a2d32",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#9ca3af" }}>
                        Step 1 · Intake · <code>orchestrator → maintenance</code>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                        Triage repair request &amp; estimate contractor quote
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#7ee2b8", fontWeight: 600 }}>Completed</span>
                  </div>
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#1f1a12",
                      border: "1px solid #4a3818",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#e3b341" }}>
                        Step 2 · Policy Guardrail · <code>APPROVAL_COST_THRESHOLD</code>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#f3f2ee", marginTop: 2 }}>
                        Quote exceeds threshold — paused for Property Manager approval
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#e3b341", fontWeight: 600 }}>Paused</span>
                  </div>
                  <div
                    style={{
                      padding: "9px 12px",
                      background: "#17191c",
                      border: "1px solid #26282c",
                      borderRadius: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, color: "#9ca3af" }}>
                        Step 3 · Verification · <code>facilitator</code>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#9ca3af", marginTop: 2 }}>
                        Awaiting approval before contractor dispatch
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "#9ca3af", fontWeight: 600 }}>Waiting</span>
                  </div>
                </>
              )}
            </div>

            {/* Live Backend Status Footer */}
            <div
              style={{
                background: "#1b1d20",
                borderTop: "1px solid #26282c",
                padding: "9px 14px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                fontSize: 11,
                color: "#9ca3af",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <IconActivity size={12} />
                <span>
                  {loading
                    ? "Connecting to backend..."
                    : `${agents.length || 7} specialized agents online`}
                </span>
              </span>
              <span className="tabular-nums">
                {metrics
                  ? `Live portfolio: ${metrics.occupancy?.occupied_beds ?? 0}/${metrics.occupancy?.total_beds ?? 0} beds · ${metrics.counts?.total_workflows ?? 0} recorded workflows`
                  : "Sign in to run live workflows"}
              </span>
            </div>
          </div>
        </section>

        {/* Section 1: Connected Orchestration Sequence */}
        <section aria-labelledby="project-overview" style={{ padding: "44px 0", borderBottom: "1px solid #e2dfd7" }}>
          <h2 id="project-overview" style={{ fontSize: 24, margin: "0 0 16px" }}>The project behind StayOps</h2>
          <div className="showcase-grid">
            <div><h3>The problem</h3><p>Co-living teams coordinate residents, vacancies, rent and maintenance across many separate tasks.</p></div>
            <div><h3>The approach</h3><p>Specialized agents share operational context and present actions for human review when approval is required.</p></div>
            <div><h3>Explore the work</h3><p>Review the architecture, setup and demonstration workflow in the project repository.</p><a href="https://github.com/sashank-karn/stayOps" target="_blank" rel="noopener noreferrer">View source and documentation →</a></div>
          </div>
        </section>
        <section id="orchestration" style={{ padding: "44px 0", borderBottom: "1px solid #e2dfd7" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 16, marginBottom: 24 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "#716e66", marginBottom: 6 }}>
                Execution Architecture
              </div>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em", color: "#161615" }}>
                From user request to verified outcome
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: "#52504a", maxWidth: 440 }}>
              No hidden chains. Every stage writes an <code>AgentTaskRecord</code> to the database so operators can
              inspect inputs, outputs, and timing.
            </p>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              background: "#ffffff",
              border: "1px solid #e2dfd7",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            {[
              {
                step: "01",
                title: "Request & Contract",
                body: "The Orchestrator validates the request and opens a persistent WorkflowExecution record.",
              },
              {
                step: "02",
                title: "Parallel Dispatch",
                body: "Independent checks—such as Vacancy Risk and Rent Ledger audits—run concurrently.",
              },
              {
                step: "03",
                title: "Sequential Handoff",
                body: "Downstream specialists (like Leasing) receive structured outputs from prior steps.",
              },
              {
                step: "04",
                title: "Verification & Gate",
                body: "The Facilitator checks schema compliance and pauses high-cost actions for human approval.",
              },
            ].map((stage, idx) => (
              <div
                key={stage.step}
                style={{
                  padding: "20px 20px",
                  borderRight: idx < 3 ? "1px solid #e2dfd7" : undefined,
                  borderBottom: "1px solid #f6f5f1",
                }}
              >
                <div className="tabular-nums" style={{ fontSize: 11, fontWeight: 700, color: "#0f5c4d", marginBottom: 8 }}>
                  STAGE {stage.step}
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: "#161615", marginBottom: 6 }}>
                  {stage.title}
                </div>
                <div style={{ fontSize: 13, color: "#52504a", lineHeight: 1.5 }}>{stage.body}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 2: Split Agent Roster & Portfolio Ledger */}
        <section
          id="roster"
          style={{
            padding: "44px 0 60px 0",
            display: "grid",
            gridTemplateColumns: "minmax(300px, 1.25fr) minmax(280px, 0.95fr)",
            gap: 24,
            alignItems: "start",
          }}
          className="roster-split"
        >
          {/* Left: Interactive 7-Agent Roster */}
          <div>
            <div style={{ marginBottom: 14 }}>
              <h2 style={{ margin: "0 0 4px 0", fontSize: 18, fontWeight: 600, letterSpacing: "-0.015em" }}>
                Specialized Agent Team ({agents.length})
              </h2>
              <p style={{ margin: 0, fontSize: 13, color: "#52504a" }}>
                Select an agent to inspect its operational responsibilities and registered tools.
              </p>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((ag) => {
                    const isSelected = selectedAgent?.id === ag.id;
                    return (
                      <tr
                        key={ag.id}
                        onClick={() => setSelectedAgentId(ag.id)}
                        style={{
                          cursor: "pointer",
                          background: isSelected ? "#faf9f6" : undefined,
                        }}
                      >
                        <td>
                          <div style={{ fontWeight: 600, color: "#161615" }}>
                            {ag.display_name || ag.name}
                          </div>
                          <div style={{ fontSize: 11, color: "#716e66" }}>
                            <code>{ag.id}</code>
                          </div>
                        </td>
                        <td style={{ color: "#52504a" }}>{ag.functional_role || ag.member}</td>
                        <td>
                          <span className={`badge ${ag.status === "blocked" ? "badge-warning" : "badge-success"}`}>
                            {ag.status || "ready"}
                          </span>
                        </td>
                        <td className="tabular-nums">{ag.completed_tasks_count ?? 0}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {selectedAgent && (
              <div className="card" style={{ marginTop: 12, padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong style={{ fontSize: 14 }}>{selectedAgent.display_name || selectedAgent.name}</strong>
                  <span style={{ fontSize: 12, color: "#716e66" }}>{selectedAgent.functional_role}</span>
                </div>
                <p style={{ margin: "0 0 10px 0", fontSize: 13, color: "#52504a" }}>{selectedAgent.role}</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(selectedAgent.tools || []).map((t: string) => (
                    <code key={t} style={{ fontSize: 11 }}>
                      {t}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Live Portfolio & Integration Readiness */}
          <div id="portfolio" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <h2 style={{ margin: "0 0 4px 0", fontSize: 18, fontWeight: 600, letterSpacing: "-0.015em" }}>
                Managed Portfolio &amp; Runtime
              </h2>
              <p style={{ margin: 0, fontSize: 13, color: "#52504a" }}>
                Live property inventory and backend service readiness.
              </p>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Property</th>
                    <th>City</th>
                    <th>Available Beds</th>
                  </tr>
                </thead>
                <tbody>
                  {properties.length === 0 ? (
                    <tr>
                      <td colSpan={3} style={{ color: "#716e66", textAlign: "center" }}>
                        {loading ? "Loading properties..." : "No properties available."}
                      </td>
                    </tr>
                  ) : (
                    properties.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div style={{ fontSize: 11, color: "#716e66" }}>{p.total_rooms} rooms</div>
                        </td>
                        <td>{p.city}</td>
                        <td className="tabular-nums">
                          <strong>{p.available_beds}</strong> / {p.total_beds}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#716e66", textTransform: "uppercase", marginBottom: 10 }}>
                Backend Integrations
              </div>
              {integrations ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                  {[
                    { label: "Database", value: integrations.database_type || "Connected", ok: true },
                    { label: "LLM Provider", value: integrations.active_llm_provider || "Configured", ok: integrations.gemini_configured },
                    { label: "Email OTP", value: integrations.email_smtp_configured ? "Configured" : "Dev mode", ok: integrations.email_smtp_configured },
                    { label: "WhatsApp Bus", value: integrations.whatsapp_configured ? "Configured" : "Simulator", ok: integrations.whatsapp_configured },
                  ].map((item) => (
                    <div key={item.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ color: "#52504a" }}>{item.label}</span>
                      <span className={`badge ${item.ok ? "badge-success" : "badge-neutral"}`}>{item.value}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 13, color: "#716e66" }}>Integration status unavailable.</div>
              )}
            </div>
          </div>
        </section>
      </main>

      <style jsx>{`
        .showcase-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; color: #52504a; line-height: 1.6; font-size: 14px; }
        .showcase-grid h3 { color: #161615; font-size: 15px; margin: 0 0 8px; }
        .showcase-grid p { margin: 0 0 12px; }
        .showcase-grid a { color: #0f5c4d; font-weight: 600; }
        @media (max-width: 700px) { .showcase-grid { grid-template-columns: 1fr; } }
        @media (max-width: 920px) {
          .hero-split,
          .roster-split {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </div>
  );
}
