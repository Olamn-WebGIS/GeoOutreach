"use client";

import { useEffect, useState } from "react";

interface WorkspaceSidebarProps {
  active: "dashboard" | "messages" | "settings";
  compact?: boolean;
}

export default function WorkspaceSidebar({ active, compact = false }: WorkspaceSidebarProps) {
  const [repliedCount, setRepliedCount] = useState(0);

  useEffect(() => {
    void fetch("/api/messages")
      .then((response) => response.json())
      .then((result) => {
        const conversations = result.conversations ?? [];
        setRepliedCount(conversations.filter((conversation: { lead: { status: string } }) => conversation.lead.status === "Replied").length);
      })
      .catch(() => setRepliedCount(0));
  }, []);

  if (compact) {
    return (
      <header className="mobile-header">
        <a className="mobile-brand" href="/" aria-label="GeoOutreach dashboard">GeoOutreach</a>
        <nav aria-label="Primary navigation">
          <a className={active === "dashboard" ? "active" : ""} href="/">Leads</a>
          <a className={active === "messages" ? "active" : ""} href="/messages">Messages{repliedCount > 0 && <span className="mobile-nav-badge">{repliedCount}</span>}</a>
          <a className={active === "settings" ? "active" : ""} href="/settings">Settings</a>
        </nav>
      </header>
    );
  }

  return (
    <aside className="sidebar">
      <div className="brand">GeoOutreach</div>
      <nav className="nav">
        <a className={`nav-link ${active === "dashboard" ? "active" : ""}`} href="/">Dashboard</a>
        <a className={`nav-link ${active === "messages" ? "active" : ""}`} href="/messages">
          <span>Messages</span>
          {repliedCount > 0 && <span className="nav-badge">{repliedCount}</span>}
        </a>
        <a className={`nav-link ${active === "settings" ? "active" : ""}`} href="/settings">Settings</a>
      </nav>
      <div className="sender-card">
        <span>Sender</span>
        <strong>Adeoye Favour Olamilekan</strong>
        <small>Remote Sensing, GIS &amp; WebGIS Developer</small>
      </div>
    </aside>
  );
}
