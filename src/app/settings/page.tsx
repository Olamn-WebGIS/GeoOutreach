"use client";

import { useEffect, useState } from "react";
import { Settings } from "@/types/lead";
import WorkspaceSidebar from "@/components/WorkspaceSidebar";

const defaults: Settings = {
  sender_name: "Adeoye Favour Olamilekan",
  sender_email: "",
  portfolio_url: "",
  daily_limit: 30,
  hourly_limit: 3,
  interval_minutes: 60,
  sending_window_start: "09:00",
  sending_window_end: "18:00",
  default_followup_days: 4,
};

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [message, setMessage] = useState("");

  useEffect(() => {
    void fetch("/api/settings").then((response) => response.json()).then((result) => {
      if (result.settings) setSettings(result.settings);
    });
  }, []);

  async function save() {
    setMessage("");
    const response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const result = await response.json();
    if (!response.ok) setMessage(result.error ?? "Could not save settings.");
    else setMessage("Settings saved.");
  }

  return (
    <main className="app-shell">
      <WorkspaceSidebar active="settings" compact />
      <WorkspaceSidebar active="settings" />
      <section className="content settings-content">
        <header className="page-header"><div><p className="eyebrow">Configuration</p><h1>Settings</h1></div>{message && <div className="notice">{message}</div>}</header>
        <section className="settings-card">
          <div className="settings-grid">
            <label>Portfolio URL<input value={settings.portfolio_url} onChange={(event) => setSettings({ ...settings, portfolio_url: event.target.value })} placeholder="https://..." /></label>
            <label>Sender name<input value={settings.sender_name} onChange={(event) => setSettings({ ...settings, sender_name: event.target.value })} /></label>
            <label>Sender email<input type="email" value={settings.sender_email} onChange={(event) => setSettings({ ...settings, sender_email: event.target.value })} /></label>
            <label>Daily limit<input type="number" min="1" max="30" value={settings.daily_limit} onChange={(event) => setSettings({ ...settings, daily_limit: Number(event.target.value) })} /></label>
            <label>Hourly limit<input type="number" min="1" max="3" value={settings.hourly_limit} onChange={(event) => setSettings({ ...settings, hourly_limit: Number(event.target.value) })} /></label>
            <label>Interval minutes<input type="number" min="1" value={settings.interval_minutes} onChange={(event) => setSettings({ ...settings, interval_minutes: Number(event.target.value) })} /></label>
            <label>Sending window start<input type="time" value={settings.sending_window_start} onChange={(event) => setSettings({ ...settings, sending_window_start: event.target.value })} /></label>
            <label>Sending window end<input type="time" value={settings.sending_window_end} onChange={(event) => setSettings({ ...settings, sending_window_end: event.target.value })} /></label>
            <label>Default follow-up days<input type="number" min="1" value={settings.default_followup_days} onChange={(event) => setSettings({ ...settings, default_followup_days: Number(event.target.value) })} /></label>
          </div>
          <button className="primary-button" onClick={save}>Save settings</button>
        </section>
      </section>
    </main>
  );
}
