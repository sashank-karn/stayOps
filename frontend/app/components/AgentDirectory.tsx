"use client";

import React, { useState } from "react";
import {
  IconActivity,
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconClock,
  IconRefresh,
} from "./Icons";

export interface AgentRecentTask {
  id: string;
  workflow_id: string;
  task_type: string;
  sender_agent: string;
  receiver_agent: string;
  status: string;
  is_parallel: boolean;
  execution_time_ms: number;
  summary?: string | null;
  created_at?: string | null;
}

export interface AgentProfile {
  id: string;
  name: string;
  display_name?: string;
  functional_role?: string;
  member?: string;
  role: string;
  responsibilities?: string[];
  status: "ready" | "working" | "blocked" | string;
  tools: string[];
  current_task?: {
    task_id: string;
    task_type: string;
    workflow_id: string;
  } | null;
  completed_tasks_count?: number;
  failed_tasks_count?: number;
  avg_execution_time_ms?: number;
  last_active_at?: string | null;
  last_output_summary?: string | null;
  blocker?: string | null;
  recent_tasks?: AgentRecentTask[];
}

const AGENT_ACCENTS: Record<string, { initials: string; bg: string; fg: string; border: string }> = {
  orchestrator: { initials: "OR", bg: "#ecf5f2", fg: "#0f5c4d", border: "#bfe0d6" },
  leasing: { initials: "LS", bg: "#ecf7f1", fg: "#146c43", border: "#b7e1c9" },
  tenant_support: { initials: "TS", bg: "#faf9f6", fg: "#52504a", border: "#cfc9bd" },
  maintenance: { initials: "MT", bg: "#fef7ec", fg: "#9a5b13", border: "#f5d8a8" },
  collections: { initials: "CF", bg: "#efece6", fg: "#161615", border: "#cfc9bd" },
  vacancy_revenue: { initials: "VR", bg: "#fef3f2", fg: "#b42318", border: "#fecdca" },
  facilitator: { initials: "FC", bg: "#f6f5f1", fg: "#161615", border: "#cfc9bd" },
};

function StatusBadge({ status }: { status: string }) {
  if (status === "working") {
    return (
      <span className="badge">
        <IconActivity size={12} />
        <span>Working</span>
      </span>
    );
  }
  if (status === "blocked") {
    return (
      <span className="badge badge-warning">
        <IconAlert size={12} />
        <span>Blocked</span>
      </span>
    );
  }
  return (
    <span className="badge badge-success">
      <IconCheck size={12} />
      <span>Ready</span>
    </span>
  );
}

interface AgentDirectoryProps {
  agents: AgentProfile[];
  onRefresh?: () => void;
  onSelectWorkflow?: (workflowId: string) => void;
}

export function AgentDirectory({ agents, onRefresh, onSelectWorkflow }: AgentDirectoryProps) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(agents[0]?.id || "orchestrator");
  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  if (!agents || agents.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", padding: 36, color: "#64748b" }}>
        No agent telemetry available.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
            Specialized Agent Team ({agents.length})
          </h2>
          <p style={{ margin: "2px 0 0 0", fontSize: 13, color: "#64748b" }}>
            Live status, responsibilities, and recent execution records from the database audit log.
          </p>
        </div>
        {onRefresh && (
          <button type="button" onClick={onRefresh} className="btn-secondary">
            <IconRefresh size={14} />
            <span>Refresh status</span>
          </button>
        )}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))",
          gap: 12,
        }}
      >
        {agents.map((ag) => {
          const accent = AGENT_ACCENTS[ag.id] || AGENT_ACCENTS.orchestrator;
          const isSelected = selectedAgent?.id === ag.id;
          return (
            <button
              key={ag.id}
              type="button"
              onClick={() => setSelectedAgentId(ag.id)}
              className="card"
              style={{
                textAlign: "left",
                padding: 16,
                borderColor: isSelected ? "var(--accent)" : "var(--border)",
                boxShadow: isSelected ? "0 0 0 2px rgba(15, 92, 77, 0.14)" : undefined,
                display: "flex",
                flexDirection: "column",
                gap: 10,
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: accent.bg,
                      color: accent.fg,
                      border: `1px solid ${accent.border}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {accent.initials}
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                      {ag.display_name || ag.name}
                    </div>
                    <div style={{ fontSize: 12, color: "#64748b" }}>
                      {ag.functional_role || ag.member || "Specialist Agent"}
                    </div>
                  </div>
                </div>
                <StatusBadge status={ag.status} />
              </div>

              <div style={{ fontSize: 12, color: "#475569", lineHeight: 1.45 }}>{ag.role}</div>

              {ag.current_task && (
                <div
                  style={{
                    fontSize: 12,
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    borderRadius: 6,
                    padding: "6px 8px",
                    color: "#1e40af",
                  }}
                >
                  Running: <strong>{ag.current_task.task_type.replace(/_/g, " ")}</strong>
                </div>
              )}

              {ag.blocker && (
                <div
                  style={{
                    fontSize: 12,
                    background: "#fffbeb",
                    border: "1px solid #fde68a",
                    borderRadius: 6,
                    padding: "6px 8px",
                    color: "#92400e",
                  }}
                >
                  {ag.blocker}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingTop: 8,
                  borderTop: "1px solid #f1f5f9",
                  fontSize: 12,
                  color: "#64748b",
                }}
              >
                <span className="tabular-nums">
                  {ag.completed_tasks_count ?? 0} completed
                  {(ag.failed_tasks_count ?? 0) > 0 ? ` · ${ag.failed_tasks_count} failed` : ""}
                </span>
                <span className="tabular-nums">
                  {ag.avg_execution_time_ms ? `${ag.avg_execution_time_ms} ms avg` : "No runs yet"}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Agent Profile & Activity Timeline */}
      {selectedAgent && (
        <div className="card" style={{ padding: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: 12,
              paddingBottom: 14,
              borderBottom: "1px solid #e2e8f0",
              marginBottom: 16,
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                  {selectedAgent.display_name || selectedAgent.name}
                </h3>
                <StatusBadge status={selectedAgent.status} />
              </div>
              <div style={{ fontSize: 13, color: "#64748b", marginTop: 2 }}>
                {selectedAgent.functional_role} · ID: <code>{selectedAgent.id}</code>
              </div>
            </div>
            {selectedAgent.last_active_at && (
              <div style={{ fontSize: 12, color: "#64748b", display: "flex", alignItems: "center", gap: 5 }}>
                <IconClock size={13} />
                <span>Last active: {new Date(selectedAgent.last_active_at).toLocaleString()}</span>
              </div>
            )}
          </div>

          <div className="grid-2">
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                Responsibilities & Capabilities
              </div>
              {selectedAgent.responsibilities && selectedAgent.responsibilities.length > 0 && (
                <ul style={{ margin: "0 0 14px 0", paddingLeft: 18, color: "#334155", fontSize: 13, lineHeight: 1.6 }}>
                  {selectedAgent.responsibilities.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
              <div style={{ fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 6 }}>
                Registered Skills / Tools
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {selectedAgent.tools?.map((tool) => (
                  <code key={tool} style={{ fontSize: 11, padding: "3px 7px" }}>
                    {tool}
                  </code>
                ))}
              </div>

              {selectedAgent.last_output_summary && (
                <div style={{ marginTop: 14, padding: 10, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>
                    Latest Contribution
                  </div>
                  <div style={{ fontSize: 13, color: "#0f172a" }}>{selectedAgent.last_output_summary}</div>
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                Recent Activity Timeline
              </div>
              {!selectedAgent.recent_tasks || selectedAgent.recent_tasks.length === 0 ? (
                <div style={{ padding: 16, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 13, color: "#64748b" }}>
                  No recorded task executions for this agent yet. Dispatch a workflow to see live activity.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {selectedAgent.recent_tasks.map((t) => (
                    <div
                      key={t.id}
                      style={{
                        padding: "10px 12px",
                        border: "1px solid #e2e8f0",
                        borderRadius: 8,
                        background: "#ffffff",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: "#0f172a" }}>
                          {t.sender_agent} <IconArrowRight size={11} /> {t.receiver_agent}:{" "}
                          <span style={{ color: "#1d4ed8" }}>{t.task_type.replace(/_/g, " ")}</span>
                        </span>
                        <span
                          className={`badge ${
                            t.status === "completed"
                              ? "badge-success"
                              : t.status === "failed"
                              ? "badge-danger"
                              : "badge-warning"
                          }`}
                          style={{ fontSize: 11, padding: "1px 6px" }}
                        >
                          {t.status}
                        </span>
                      </div>
                      {t.summary && (
                        <div style={{ fontSize: 12, color: "#475569" }}>{t.summary}</div>
                      )}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "#94a3b8" }}>
                        <span className="tabular-nums">
                          {t.is_parallel ? "Parallel" : "Sequential"} · {t.execution_time_ms} ms
                          {t.created_at ? ` · ${new Date(t.created_at).toLocaleTimeString()}` : ""}
                        </span>
                        {onSelectWorkflow && (
                          <button
                            type="button"
                            onClick={() => onSelectWorkflow(t.workflow_id)}
                            style={{
                              background: "none",
                              border: "none",
                              padding: 0,
                              color: "#1d4ed8",
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          >
                            Inspect workflow
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
