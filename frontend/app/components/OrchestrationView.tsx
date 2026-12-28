"use client";

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../lib/api";
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconClock,
  IconCopy,
  IconPlay,
  IconRefresh,
  IconShield,
  IconWorkflow,
} from "./Icons";

export interface WorkflowTaskItem {
  id: string;
  task_id: string;
  sender_agent: string;
  receiver_agent: string;
  task_type: string;
  input_data?: Record<string, any>;
  output_data?: Record<string, any> | null;
  status: string;
  is_parallel: boolean;
  execution_order: number;
  execution_time_ms: number;
  error_message?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface WorkflowSummary {
  id: string;
  workflow_type: string;
  status: string;
  initiator: string;
  tasks_count: number;
  total_duration_ms?: number;
  approvals_pending?: number;
  error_message?: string | null;
  created_at: string;
}

export interface WorkflowDetail extends WorkflowSummary {
  input_payload?: Record<string, any>;
  summary_result?: Record<string, any> | null;
  tasks: WorkflowTaskItem[];
  approvals?: Array<{
    id: string;
    agent_name: string;
    action_type: string;
    estimated_cost: number;
    description: string;
    status: string;
    reviewed_by?: string | null;
    review_notes?: string | null;
  }>;
  lifecycle?: Array<{
    key: string;
    label: string;
    status: string;
  }>;
}

interface OrchestrationViewProps {
  workflows: WorkflowSummary[];
  initialWorkflowId?: string | null;
  canDispatch?: boolean;
  canApprove?: boolean;
  onWorkflowsChanged?: () => void;
}

function WorkflowStatusBadge({ status }: { status: string }) {
  if (status === "completed") {
    return (
      <span className="badge badge-success">
        <IconCheck size={11} />
        <span>Completed</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="badge badge-danger">
        <IconAlert size={11} />
        <span>Failed</span>
      </span>
    );
  }
  if (status === "needs_approval" || status === "waiting") {
    return (
      <span className="badge badge-warning">
        <IconShield size={11} />
        <span>Needs approval</span>
      </span>
    );
  }
  return (
    <span className="badge">
      <IconClock size={11} />
      <span>{status}</span>
    </span>
  );
}

export function OrchestrationView({
  workflows,
  initialWorkflowId,
  canDispatch = true,
  canApprove = false,
  onWorkflowsChanged,
}: OrchestrationViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(initialWorkflowId || workflows[0]?.id || null);
  const [detail, setDetail] = useState<WorkflowDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [selectedTask, setSelectedTask] = useState<WorkflowTaskItem | null>(null);
  const [livePolling, setLivePolling] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Task submission state
  const [prompt, setPrompt] = useState("");
  const [targetAgent, setTargetAgent] = useState("orchestrator");
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [reviewingApprovalId, setReviewingApprovalId] = useState<string | null>(null);

  useEffect(() => {
    if (initialWorkflowId) {
      setSelectedId(initialWorkflowId);
    } else if (!selectedId && workflows.length > 0) {
      setSelectedId(workflows[0].id);
    }
  }, [initialWorkflowId, workflows, selectedId]);

  const loadWorkflowDetail = useCallback(async (wfId: string) => {
    setDetailLoading(true);
    setDetailError("");
    try {
      const res = await apiFetch(`/api/workflows/${wfId}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Unable to load workflow execution details.");
      }
      const data: WorkflowDetail = await res.json();
      setDetail(data);
      setSelectedTask((prev) => {
        if (!data.tasks || data.tasks.length === 0) return null;
        if (prev) {
          const match = data.tasks.find((t) => t.id === prev.id);
          if (match) return match;
        }
        return data.tasks[0];
      });
    } catch (err: any) {
      setDetailError(err.message || "Failed to fetch workflow details.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadWorkflowDetail(selectedId);
    }
  }, [selectedId, loadWorkflowDetail]);

  // Live polling for active workflows
  useEffect(() => {
    if (!livePolling) return;
    const hasActive = detail?.status === "running" || workflows.some((w) => w.status === "running");
    const intervalMs = hasActive ? 3000 : 12000;
    const timer = setInterval(() => {
      if (selectedId) loadWorkflowDetail(selectedId);
      if (onWorkflowsChanged) onWorkflowsChanged();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [livePolling, detail?.status, workflows, selectedId, loadWorkflowDetail, onWorkflowsChanged]);

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !prompt.trim()) return;
    setSubmitting(true);
    setSubmitNotice(null);

    try {
      const res = await apiFetch("/api/agents/dispatch", {
        method: "POST",
        body: JSON.stringify({
          prompt: prompt.trim(),
          target_agent: targetAgent === "orchestrator" ? undefined : targetAgent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Task dispatch failed.");
      }
      setSubmitNotice({
        tone: "success",
        text: `Accepted and executed in ${data.execution_time_ms} ms (Workflow ${data.workflow_id.slice(0, 8)}).`,
      });
      setPrompt("");
      if (onWorkflowsChanged) onWorkflowsChanged();
      if (data.workflow_id) {
        setSelectedId(data.workflow_id);
        await loadWorkflowDetail(data.workflow_id);
      }
    } catch (err: any) {
      setSubmitNotice({ tone: "error", text: err.message || "Failed to submit task." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async () => {
    if (!detail || retrying) return;
    setRetrying(true);
    try {
      const res = await apiFetch(`/api/workflows/${detail.id}/retry`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Retry failed.");
      if (onWorkflowsChanged) onWorkflowsChanged();
      if (data.workflow_id) {
        setSelectedId(data.workflow_id);
        await loadWorkflowDetail(data.workflow_id);
      } else {
        await loadWorkflowDetail(detail.id);
      }
    } catch (err: any) {
      setDetailError(err.message || "Unable to retry workflow.");
    } finally {
      setRetrying(false);
    }
  };

  const handleApprovalAction = async (approvalId: string, action: "approved" | "rejected") => {
    setReviewingApprovalId(approvalId);
    try {
      const res = await apiFetch(`/api/approvals/${approvalId}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reviewed_by: "Operations Reviewer",
          notes: `${action === "approved" ? "Approved" : "Rejected"} from Orchestration Inspector`,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Approval update failed.");
      }
      if (selectedId) await loadWorkflowDetail(selectedId);
      if (onWorkflowsChanged) onWorkflowsChanged();
    } catch (err: any) {
      setDetailError(err.message || "Failed to update approval.");
    } finally {
      setReviewingApprovalId(null);
    }
  };

  const copyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1500);
  };

  // Group tasks by execution_order to visualize sequential vs parallel lanes
  const groupedStages = React.useMemo(() => {
    if (!detail?.tasks) return [];
    const map = new Map<number, WorkflowTaskItem[]>();
    detail.tasks.forEach((t) => {
      const order = t.execution_order || 1;
      const list = map.get(order) || [];
      list.push(t);
      map.set(order, list);
    });
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [detail]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Task Submission Panel */}
      {canDispatch && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                Submit Task to Multi-Agent Orchestrator
              </h2>
              <p style={{ margin: "2px 0 0 0", fontSize: 12, color: "#64748b" }}>
                The orchestrator decomposes your request, selects specialist agents, and records every handoff below.
              </p>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#475569", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={livePolling}
                onChange={(e) => setLivePolling(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>Live monitoring</span>
            </label>
          </div>

          <form onSubmit={handleDispatch} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe an operational task (e.g., Audit overdue rent payments or assess 30-day vacancy loss)..."
                aria-label="Task instruction"
                style={{ flex: "1 1 320px" }}
                required
              />
              <select
                value={targetAgent}
                onChange={(e) => setTargetAgent(e.target.value)}
                aria-label="Target agent"
                style={{ flex: "0 1 220px" }}
              >
                <option value="orchestrator">Auto-route (Orchestrator)</option>
                <option value="leasing">Leasing Specialist</option>
                <option value="tenant_support">Tenant Support</option>
                <option value="maintenance">Maintenance Ops</option>
                <option value="collections">Collections &amp; Finance</option>
                <option value="vacancy_revenue">Vacancy &amp; Revenue</option>
              </select>
              <button type="submit" disabled={submitting || !prompt.trim()} className="btn-primary">
                <IconPlay size={14} />
                <span>{submitting ? "Executing..." : "Run workflow"}</span>
              </button>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {[
                "Assess portfolio occupancy and 30-day vacancy downtime loss",
                "Audit overdue rent payments and 30-day cashflow forecast",
                "Evaluate open maintenance tickets and contractor readiness",
                "Find available PG rooms in Bengaluru under 15000",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPrompt(preset)}
                  className="btn-secondary"
                  style={{ padding: "4px 10px", fontSize: 11 }}
                >
                  {preset}
                </button>
              ))}
            </div>

            {submitNotice && (
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 6,
                  fontSize: 12,
                  background: submitNotice.tone === "success" ? "#f0fdf4" : "#fef2f2",
                  border: `1px solid ${submitNotice.tone === "success" ? "#bbf7d0" : "#fecaca"}`,
                  color: submitNotice.tone === "success" ? "#15803d" : "#b91c1c",
                }}
              >
                {submitNotice.text}
              </div>
            )}
          </form>
        </div>
      )}

      {/* Split Workspace: Workflow List + Dependency Inspector */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(260px, 340px) 1fr", gap: 16, alignItems: "start" }} className="orchestration-grid">
        {/* Left: Execution History */}
        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
              Executions ({workflows.length})
            </div>
            {onWorkflowsChanged && (
              <button type="button" onClick={onWorkflowsChanged} className="btn-secondary" style={{ padding: "4px 8px", fontSize: 11 }}>
                <IconRefresh size={12} />
                <span>Sync</span>
              </button>
            )}
          </div>

          {workflows.length === 0 ? (
            <div style={{ padding: 16, fontSize: 12, color: "#64748b", textAlign: "center" }}>
              No workflow executions recorded yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 620, overflowY: "auto" }}>
              {workflows.map((wf) => {
                const isSelected = wf.id === selectedId;
                return (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => setSelectedId(wf.id)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderRadius: 6,
                      border: `1px solid ${isSelected ? "var(--accent)" : "var(--border)"}`,
                      background: isSelected ? "var(--accent-light)" : "var(--surface)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                        {wf.workflow_type.replace(/_/g, " ")}
                      </span>
                      <WorkflowStatusBadge status={wf.status} />
                    </div>
                    <div style={{ fontSize: 11, color: "#64748b", display: "flex", justifyContent: "space-between" }}>
                      <span>
                        {wf.tasks_count} task{wf.tasks_count === 1 ? "" : "s"} · {wf.initiator}
                      </span>
                      <span className="tabular-nums">
                        {wf.total_duration_ms ? `${wf.total_duration_ms} ms` : ""}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: "#94a3b8" }}>
                      {new Date(wf.created_at).toLocaleString()}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Orchestration Detail & Dependency Graph */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          {!selectedId ? (
            <div className="card" style={{ padding: 36, textAlign: "center", color: "#64748b" }}>
              Select a workflow execution to inspect its lifecycle, agent handoffs, and outputs.
            </div>
          ) : detailLoading && !detail ? (
            <div className="card" style={{ padding: 36, textAlign: "center", color: "#64748b" }}>
              Loading workflow execution trace...
            </div>
          ) : detailError ? (
            <div className="card" style={{ padding: 20, color: "#b91c1c", background: "#fef2f2", borderColor: "#fecaca" }}>
              {detailError}
            </div>
          ) : detail ? (
            <>
              {/* Header & Lifecycle Stepper */}
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <IconWorkflow size={16} />
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                        {detail.workflow_type.replace(/_/g, " ")}
                      </h3>
                      <WorkflowStatusBadge status={detail.status} />
                    </div>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                      ID: <code>{detail.id}</code> · Initiator: <strong>{detail.initiator}</strong> · Total agent time:{" "}
                      <span className="tabular-nums">{detail.total_duration_ms ?? 0} ms</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {detail.status === "failed" && canDispatch && (
                      <button type="button" onClick={handleRetry} disabled={retrying} className="btn-secondary">
                        <IconRefresh size={13} />
                        <span>{retrying ? "Retrying..." : "Retry workflow"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => loadWorkflowDetail(detail.id)}
                      className="btn-secondary"
                      style={{ padding: "6px 10px", fontSize: 12 }}
                    >
                      <IconRefresh size={13} />
                      <span>Refresh</span>
                    </button>
                  </div>
                </div>

                {/* Lifecycle Stages */}
                {detail.lifecycle && detail.lifecycle.length > 0 && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 8,
                      paddingTop: 12,
                      borderTop: "1px solid #f1f5f9",
                    }}
                  >
                    {detail.lifecycle.map((stage, idx) => (
                      <div
                        key={stage.key}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          border: "1px solid #e2e8f0",
                          background:
                            stage.status === "completed"
                              ? "#f0fdf4"
                              : stage.status === "failed"
                              ? "#fef2f2"
                              : stage.status === "waiting"
                              ? "#fffbeb"
                              : "#f8fafc",
                        }}
                      >
                        <div style={{ fontSize: 10, fontWeight: 700, color: "#64748b", textTransform: "uppercase" }}>
                          Stage {idx + 1} · {stage.status}
                        </div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "#0f172a", marginTop: 2 }}>
                          {stage.label}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {detail.error_message && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 10,
                      borderRadius: 6,
                      background: "#fef2f2",
                      border: "1px solid #fecaca",
                      color: "#b91c1c",
                      fontSize: 12,
                    }}
                  >
                    <strong>Workflow Error:</strong> {detail.error_message}
                  </div>
                )}
              </div>

              {/* Linked Human-in-the-Loop Approvals */}
              {detail.approvals && detail.approvals.length > 0 && (
                <div className="card" style={{ borderColor: "#fde68a", background: "#fffbeb" }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#92400e", marginBottom: 8 }}>
                    Human-in-the-Loop Approval Gate
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {detail.approvals.map((app) => (
                      <div
                        key={app.id}
                        style={{
                          background: "#ffffff",
                          border: "1px solid #fde68a",
                          borderRadius: 8,
                          padding: 12,
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 10,
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#0f172a" }}>
                            {app.action_type.replace(/_/g, " ")} · ₹{Number(app.estimated_cost || 0).toLocaleString()}
                          </div>
                          <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>{app.description}</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <WorkflowStatusBadge status={app.status === "pending" ? "needs_approval" : app.status} />
                          {canApprove && app.status === "pending" && (
                            <>
                              <button
                                type="button"
                                disabled={reviewingApprovalId === app.id}
                                onClick={() => handleApprovalAction(app.id, "approved")}
                                className="btn-primary"
                                style={{ padding: "5px 10px", fontSize: 12 }}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={reviewingApprovalId === app.id}
                                onClick={() => handleApprovalAction(app.id, "rejected")}
                                className="btn-danger"
                                style={{ padding: "5px 10px", fontSize: 12 }}
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Dependency & Parallelism Graph */}
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                      Task Dependency &amp; Execution Flow
                    </h4>
                    <div style={{ fontSize: 12, color: "#64748b" }}>
                      Click any task node to inspect inputs, agent handoffs, and outputs.
                    </div>
                  </div>
                </div>

                {groupedStages.length === 0 ? (
                  <div style={{ padding: 16, fontSize: 13, color: "#64748b", background: "#f8fafc", borderRadius: 8 }}>
                    No subtasks recorded for this workflow.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {groupedStages.map(([order, stageTasks]) => {
                      const isParallelLane = stageTasks.length > 1 || stageTasks.some((t) => t.is_parallel);
                      return (
                        <div
                          key={order}
                          style={{
                            border: "1px solid #e2e8f0",
                            borderRadius: 8,
                            padding: 12,
                            background: isParallelLane ? "#f8fafc" : "#ffffff",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#475569", textTransform: "uppercase" }}>
                              Step {order} {isParallelLane ? "· Parallel Execution" : "· Sequential"}
                            </span>
                            {order > 1 && (
                              <span style={{ fontSize: 11, color: "#64748b" }}>
                                Depends on Step {order - 1}
                              </span>
                            )}
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: isParallelLane
                                ? "repeat(auto-fit, minmax(220px, 1fr))"
                                : "1fr",
                              gap: 10,
                            }}
                          >
                            {stageTasks.map((task) => {
                              const isTaskSelected = selectedTask?.id === task.id;
                              return (
                                <button
                                  key={task.id}
                                  type="button"
                                  onClick={() => setSelectedTask(task)}
                                  style={{
                                    textAlign: "left",
                                    padding: "10px 12px",
                                    borderRadius: 6,
                                    border: `1px solid ${isTaskSelected ? "var(--accent)" : "var(--border-strong)"}`,
                                    background: isTaskSelected ? "var(--accent-light)" : "var(--surface)",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: 4,
                                  }}
                                >
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                                    <span style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                                      {task.task_type.replace(/_/g, " ")}
                                    </span>
                                    <WorkflowStatusBadge status={task.status} />
                                  </div>
                                  <div style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 5 }}>
                                    <span>{task.sender_agent}</span>
                                    <IconArrowRight size={11} />
                                    <strong>{task.receiver_agent}</strong>
                                  </div>
                                  <div style={{ fontSize: 11, color: "#64748b" }} className="tabular-nums">
                                    Duration: {task.execution_time_ms} ms
                                  </div>
                                  {task.error_message && (
                                    <div style={{ fontSize: 11, color: "#b91c1c", marginTop: 2 }}>
                                      {task.error_message}
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected Task Output & Payload Inspector */}
              {selectedTask && (
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                    <div>
                      <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
                        Task Inspector: {selectedTask.task_type.replace(/_/g, " ")}
                      </h4>
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                        Assigned to <strong>{selectedTask.receiver_agent}</strong> · From {selectedTask.sender_agent} ·{" "}
                        {selectedTask.is_parallel ? "Parallel" : "Sequential"} (Order {selectedTask.execution_order})
                      </div>
                    </div>
                    <WorkflowStatusBadge status={selectedTask.status} />
                  </div>

                  <div className="grid-2">
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Input Payload</span>
                        <button
                          type="button"
                          onClick={() => copyText(JSON.stringify(selectedTask.input_data || {}, null, 2), "input")}
                          className="btn-secondary"
                          style={{ padding: "2px 8px", fontSize: 11 }}
                        >
                          <IconCopy size={12} />
                          <span>{copiedId === "input" ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          padding: 10,
                          borderRadius: 6,
                          background: "#f8fafc",
                          border: "1px solid #e2e8f0",
                          fontSize: 11,
                          overflowX: "auto",
                          maxHeight: 240,
                        }}
                      >
                        {JSON.stringify(selectedTask.input_data || {}, null, 2)}
                      </pre>
                    </div>

                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Agent Output</span>
                        <button
                          type="button"
                          onClick={() => copyText(JSON.stringify(selectedTask.output_data || {}, null, 2), "output")}
                          className="btn-secondary"
                          style={{ padding: "2px 8px", fontSize: 11 }}
                        >
                          <IconCopy size={12} />
                          <span>{copiedId === "output" ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          padding: 10,
                          borderRadius: 6,
                          background: "#f8fafc",
                          border: "1px solid #e2e8f0",
                          fontSize: 11,
                          overflowX: "auto",
                          maxHeight: 240,
                        }}
                      >
                        {selectedTask.output_data
                          ? JSON.stringify(selectedTask.output_data, null, 2)
                          : selectedTask.error_message || "No output recorded."}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      <style jsx>{`
        @media (max-width: 960px) {
          .orchestration-grid {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </div>
  );
}
