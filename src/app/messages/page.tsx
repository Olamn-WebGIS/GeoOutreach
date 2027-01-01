"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import WorkspaceSidebar from "@/components/WorkspaceSidebar";
import { EmailMessage, Lead } from "@/types/lead";

interface Conversation {
  lead: Lead;
  messages: EmailMessage[];
  latestMessage: EmailMessage | null;
}

function dateLabel(value: string): string {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
}

function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function MessagesPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"All" | "Replied" | "Sent">("All");
  const [replyBody, setReplyBody] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const chatEndRef = useRef<HTMLDivElement>(null);

  async function loadConversations(preferredId = "") {
    setLoading(true);
    try {
      const response = await fetch("/api/messages");
      const result = await response.json();
      const next = (result.conversations ?? []) as Conversation[];
      setConversations(next);
      setSelectedId((current) => {
        if (preferredId) return preferredId;
        if (next.some((item) => item.lead.id === current)) return current;
        if (typeof window !== "undefined" && window.innerWidth > 680) return next[0]?.lead.id || "";
        return "";
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadConversations(); }, []);

  const filtered = useMemo(() => conversations.filter((conversation) => {
    const matchesFilter = filter === "All" || conversation.lead.status === filter;
    const haystack = `${conversation.lead.company_name} ${conversation.lead.decision_maker_name ?? ""} ${conversation.lead.email ?? ""}`.toLowerCase();
    return matchesFilter && haystack.includes(search.trim().toLowerCase());
  }), [conversations, filter, search]);

  const active = conversations.find((conversation) => conversation.lead.id === selectedId) ?? null;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [active?.messages.length, selectedId]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const updateViewport = () => {
      const keyboardHeight = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      document.documentElement.style.setProperty("--keyboard-height", `${keyboardHeight}px`);
      document.documentElement.style.setProperty("--visible-height", `${viewport.height}px`);
      requestAnimationFrame(() => chatEndRef.current?.scrollIntoView({ block: "end" }));
    };

    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    viewport.addEventListener("scroll", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      viewport.removeEventListener("scroll", updateViewport);
      document.documentElement.style.removeProperty("--keyboard-offset");
      document.documentElement.style.removeProperty("--keyboard-height");
      document.documentElement.style.removeProperty("--visible-height");
    };
  }, []);

  async function sendReply() {
    if (!active || !replyBody.trim() || sending) return;
    setSending(true);
    try {
      const response = await fetch("/api/replies/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: active.lead.id, body: replyBody }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Reply could not be sent.");
      const messages = (result.messages ?? []) as EmailMessage[];
      setConversations((current) => current.map((conversation) =>
        conversation.lead.id === active.lead.id
          ? { ...conversation, messages, latestMessage: messages.at(-1) ?? conversation.latestMessage }
          : conversation,
      ));
      setReplyBody("");
      requestAnimationFrame(() => chatEndRef.current?.scrollIntoView({ block: "end" }));
    } catch (error) {
      alert(error instanceof Error ? error.message : "Reply could not be sent.");
    } finally {
      setSending(false);
    }
  }

  let previousDay = "";

  return (
    <main className="app-shell messages-app">
      <WorkspaceSidebar active="messages" compact />
      <WorkspaceSidebar active="messages" />
      <section className={`messages-workspace ${active ? "has-active" : ""}`}>
        <aside className="conversation-list">
          <div className="conversation-toolbar">
            <h1>Messages</h1>
            <label className="conversation-search">
              <span aria-hidden="true">⌕</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" />
            </label>
            <div className="conversation-pills" aria-label="Filter conversations">
              {(["All", "Replied", "Sent"] as const).map((item) => (
                <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item}</button>
              ))}
            </div>
          </div>
          <div className="conversation-rows">
            {loading ? (
              <div className="conversation-empty">Loading conversations...</div>
            ) : filtered.length ? filtered.map((conversation) => {
              const latest = conversation.latestMessage;
              const preview = latest?.body || "No email messages yet";
              return (
                <button
                  key={conversation.lead.id}
                  className={`conversation-row ${active?.lead.id === conversation.lead.id ? "selected" : ""}`}
                  onClick={() => setSelectedId(conversation.lead.id)}
                >
                  <span className="conversation-avatar">{conversation.lead.company_name.slice(0, 1).toUpperCase()}</span>
                  <span className="conversation-copy">
                    <span className="conversation-name-line">
                      <strong>{conversation.lead.company_name}</strong>
                      {latest && <time>{new Date(latest.created_at).toLocaleDateString([], { month: "short", day: "numeric" })}</time>}
                    </span>
                    <span className="conversation-preview-line">
                      <span className={`status-dot ${conversation.lead.status.toLowerCase()}`} aria-label={conversation.lead.status} />
                      <span>{preview.replace(/\s+/g, " ")}</span>
                    </span>
                  </span>
                </button>
              );
            }) : (
              <div className="conversation-empty">
                <strong>No sent or replied messages yet</strong>
                <span>Queued emails will appear here after sending.</span>
              </div>
            )}
          </div>
        </aside>

        <section className="chat-window">
          {active ? (
            <>
              <header className="chat-header">
                <button className="mobile-back" onClick={() => setSelectedId("")} aria-label="Back to conversations">‹</button>
                <span className="chat-avatar">{active.lead.company_name.slice(0, 1).toUpperCase()}</span>
                <div className="chat-person">
                  {active.lead.website ? (
                    <a className="chat-company-link" href={active.lead.website} target="_blank" rel="noreferrer">
                      <strong>{active.lead.company_name}</strong>
                    </a>
                  ) : (
                    <strong>{active.lead.company_name}</strong>
                  )}
                  <span>{[active.lead.decision_maker_name, active.lead.decision_maker_title].filter(Boolean).join(" · ") || "Decision maker not identified"}</span>
                  <small>{active.lead.email || "Recipient email not set"}</small>
                </div>
                <div className="chat-actions">
                  {active.lead.website && <a className="secondary-button" href={active.lead.website} target="_blank" rel="noreferrer">Website</a>}
                </div>
              </header>

              <div className="chat-scroll">
                {active.messages.map((message, index) => {
                  const day = dateLabel(message.created_at);
                  const showDate = day !== previousDay;
                  previousDay = day;
                  const showSubject = index === 0 || active.messages[index - 1]?.subject !== message.subject;
                  return (
                    <div className="chat-item" key={message.id}>
                      {showDate && <div className="date-label"><span>{day}</span></div>}
                      {showSubject && <div className="thread-subject">{message.subject}</div>}
                      <article className={`chat-bubble ${message.direction}`}>
                        <p>{message.body}</p>
                        <span className="bubble-meta">
                          {timeLabel(message.created_at)}
                          {message.direction === "outbound" && <b aria-label="Sent"> ✓✓</b>}
                        </span>
                      </article>
                    </div>
                  );
                })}
                {!active.messages.length && (
                  <div className="chat-empty"><strong>No messages in this thread yet</strong><span>Send a reply to start the conversation.</span></div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="chat-composer">
                <textarea
                  value={replyBody}
                  onChange={(event) => setReplyBody(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault();
                      void sendReply();
                    }
                  }}
                  placeholder="Type a reply..."
                  aria-label="Reply message"
                />
                <button className="send-button" onClick={sendReply} disabled={!replyBody.trim() || sending}>
                  {sending ? "Sending..." : "Send"}
                </button>
              </div>
            </>
          ) : (
            <div className="chat-no-selection">
              <strong>Select a conversation</strong>
              <span>Choose a sent or replied lead from the list.</span>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
