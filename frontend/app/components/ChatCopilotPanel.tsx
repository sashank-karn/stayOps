"use client";

import React, { useState } from "react";
import { apiFetch } from "../lib/api";
import { IconArrowRight, IconMessage, IconX } from "./Icons";

interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  agent?: string;
  timestamp: string;
}

interface ChatCopilotPanelProps {
  roleContext: string;
  userEmail?: string;
  tenantId?: string;
  initialGreeting: string;
  suggestions?: string[];
  onActionCompleted?: () => void;
}

export function ChatCopilotPanel({
  roleContext,
  userEmail,
  tenantId,
  initialGreeting,
  suggestions = [],
  onActionCompleted,
}: ChatCopilotPanelProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "init-1",
      sender: "assistant",
      text: initialGreeting,
      agent: "Orchestrator",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);

  const sendMessage = async (textOverride?: string) => {
    const query = (textOverride ?? input).trim();
    if (!query || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: "user",
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!textOverride) setInput("");
    setLoading(true);

    try {
      const res = await apiFetch("/api/agents/chat", {
        method: "POST",
        body: JSON.stringify({
          message: query,
          context: {
            user_role: roleContext,
            email: userEmail,
            tenant_id: tenantId,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Unable to process request.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: "assistant",
          text: data.response || "Completed.",
          agent: data.agent || "StayOps Orchestrator",
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
      if (onActionCompleted) onActionCompleted();
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          text: err.message || "Request failed. Please try again.",
          agent: "System",
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="btn-primary"
          aria-label="Open operations assistant"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 90,
            padding: "10px 16px",
            boxShadow: "0 4px 14px rgba(15, 23, 42, 0.18)",
          }}
        >
          <IconMessage size={16} />
          <span>Assistant</span>
        </button>
      )}

      {open && (
        <aside
          aria-label="Operations Assistant"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            width: "min(400px, calc(100vw - 32px))",
            height: "min(540px, calc(100vh - 40px))",
            background: "#ffffff",
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            boxShadow: "0 12px 32px rgba(15, 23, 42, 0.16)",
            display: "flex",
            flexDirection: "column",
            zIndex: 95,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              padding: "12px 14px",
              borderBottom: "1px solid #e2e8f0",
              background: "#f8fafc",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>Operations Assistant</div>
              <div style={{ fontSize: 11, color: "#64748b" }}>Connected to StayOps Orchestrator</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="btn-secondary"
              style={{ padding: "4px 6px" }}
              aria-label="Close assistant"
            >
              <IconX size={15} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.sender === "user" ? "flex-end" : "flex-start",
                  maxWidth: "88%",
                  padding: "9px 12px",
                  borderRadius: 8,
                  fontSize: 13,
                  lineHeight: 1.45,
                  background: m.sender === "user" ? "var(--ink)" : "var(--surface-muted)",
                  color: m.sender === "user" ? "#ffffff" : "var(--text)",
                }}
              >
                {m.sender === "assistant" && m.agent && (
                  <div style={{ fontSize: 10, fontWeight: 700, color: "#475569", marginBottom: 3, textTransform: "uppercase" }}>
                    {m.agent}
                  </div>
                )}
                <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
                <div
                  style={{
                    fontSize: 10,
                    marginTop: 4,
                    opacity: 0.7,
                    textAlign: "right",
                  }}
                >
                  {m.timestamp}
                </div>
              </div>
            ))}
            {loading && (
              <div style={{ fontSize: 12, color: "#64748b", padding: "4px 2px" }}>
                Routing to specialized agent...
              </div>
            )}
          </div>

          {suggestions.length > 0 && (
            <div style={{ padding: "6px 12px", borderTop: "1px solid #f1f5f9", display: "flex", gap: 6, overflowX: "auto" }}>
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => sendMessage(s)}
                  className="btn-secondary"
                  style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap" }}
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            style={{
              padding: 10,
              borderTop: "1px solid #e2e8f0",
              display: "flex",
              gap: 8,
            }}
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask or command an agent..."
              aria-label="Assistant message"
              style={{ flex: 1 }}
            />
            <button type="submit" disabled={loading || !input.trim()} className="btn-primary" aria-label="Send message">
              <IconArrowRight size={15} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
