"use client";

import { useCallback, useEffect, useState } from "react";
import { EmailMessage, Lead } from "@/types/lead";
import WorkspaceSidebar from "@/components/WorkspaceSidebar";

export default function Home() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [region, setRegion] = useState("");
  const [segment, setSegment] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Lead | null>(null);
  const [draft, setDraft] = useState<Lead | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [niche, setNiche] = useState("Real estate developer");
  const [targetRegion, setTargetRegion] = useState("");
  const [city, setCity] = useState("United Kingdom");
  const [importText, setImportText] = useState("");
  const [importMode, setImportMode] = useState<"osm" | "google" | "import">("osm");
  const [today, setToday] = useState("");
  const [totalLeads, setTotalLeads] = useState(0);
  const [reviewTab, setReviewTab] = useState<"details" | "conversation">("details");
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [replyBody, setReplyBody] = useState("");
  const [sendPaused, setSendPaused] = useState(false);
  const [actionError, setActionError] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const followUpAvailable = Boolean(
    draft?.follow_up_at
    && new Date(draft.follow_up_at).getTime() <= Date.now()
    && draft.status !== "Replied"
  );

  const loadLeads = useCallback(async () => {
    const params = new URLSearchParams();
    if (region) params.set("region", region);
    if (segment) params.set("segment", segment);
    if (status) params.set("status", status);
    params.set("limit", String(pageSize));
    params.set("offset", String((page - 1) * pageSize));
    const response = await fetch(`/api/leads?${params}`);
    const result = await response.json();
    setLeads(result.leads ?? []);
    setTotalLeads(result.total ?? result.leads?.length ?? 0);
  }, [region, segment, status, page]);

  useEffect(() => { void loadLeads(); }, [loadLeads]);
  useEffect(() => {
    setPage(1);
  }, [region, segment, status]);
  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10));
  }, []);
  useEffect(() => {
    const leadId = new URLSearchParams(window.location.search).get("lead");
    if (!leadId) return;
    void fetch(`/api/leads`)
      .then((response) => response.json())
      .then((result) => {
        const lead = (result.leads ?? []).find((item: Lead) => item.id === leadId);
        if (lead) openLead(lead);
      });
  }, []);

  function openLead(lead: Lead) {
    setSelected(lead);
    setDraft({ ...lead });
    setReviewTab("details");
    setReplyBody("");
    setActionError("");
    void loadThread(lead.id);
  }

  async function loadThread(leadId: string) {
    try {
      const response = await fetch(`/api/messages?leadId=${encodeURIComponent(leadId)}`);
      const result = await response.json();
      setMessages(result.messages ?? []);
    } catch {
      setMessages([]);
    }
  }

  async function sendReply() {
    if (!draft || !replyBody.trim()) return;
    setBusy("Sending reply...");
    setNotice("");
    try {
      const response = await fetch("/api/replies/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: draft.id, body: replyBody }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Reply could not be sent.");
      setMessages(result.messages ?? []);
      setReplyBody("");
      setNotice("Reply sent from Gmail SMTP.");
      await loadLeads();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Reply could not be sent.");
    } finally {
      setBusy("");
    }
  }

  async function discover() {
    setBusy("Discovering...");
    setNotice("");
    if (importMode !== "import" && !city.trim()) {
      setBusy("");
      setNotice("Select a country before discovering firms.");
      return;
    }
    try {
      const endpoint = importMode === "osm" ? "/api/discover/osm" : "/api/discover";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(importMode === "import"
          ? { niche, region: targetRegion, cityKeywords: city, mode: "import", importText }
          : importMode === "osm"
            ? { niche, region: city, cityOrKeywords: city }
            : { niche, region: city, cityKeywords: city, mode: "search" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Discovery failed.");
      await loadLeads();
      setNotice(`Imported ${result.inserted} new lead(s); ${result.rejected ?? 0} skipped. No drafts generated.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Discovery failed.");
    } finally {
      setBusy("");
    }
  }

  async function auditLead() {
    if (!draft) return;
    setBusy("Running audit...");
    setNotice("");
    try {
      const response = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: draft.id }),
      });
      const result = await response.json();
      if (!response.ok) {
        const diagnostics = [
          result.error,
          typeof result.websiteScrapingSucceeded === "boolean"
            ? `Website scrape: ${result.websiteScrapingSucceeded ? "succeeded" : "failed"}`
            : null,
        ].filter(Boolean).join(" | ");
        throw new Error(diagnostics || "Audit failed.");
      }
      setDraft(result);
      setNotice("Mini GIS audit complete. Draft generated.");
      await loadLeads();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Audit failed.");
    } finally {
      setBusy("");
    }
  }

  async function leadAction(action: "save" | "skip" | "approve" | "generate_followup" | "approve_followup") {
    if (!draft) return;
    setActionError("");
    setBusy(
      action === "approve" || action === "approve_followup"
        ? "Validating and sending..."
        : action === "generate_followup"
          ? "Generating follow-up..."
          : "Saving...",
    );
    setNotice("");
    try {
      const response = await fetch("/api/leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: draft.id, action, fields: draft }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 429) setSendPaused(true);
        throw new Error(result.error ?? "Action failed.");
      }
      if (action === "generate_followup") {
        setDraft((current) => current ? {
          ...current,
          follow_up_subject: result.subject ?? current.follow_up_subject,
          follow_up_body: result.body ?? current.follow_up_body,
          follow_up_status: "Pending Review",
        } : current);
        setNotice("Gemini generated a follow-up draft for review.");
      } else {
        setNotice(
          action === "approve" || action === "approve_followup"
            ? action === "approve"
              ? "Email sent immediately."
              : "Follow-up sent immediately."
            : action === "skip"
              ? "Lead disqualified."
              : "Draft saved.",
        );
      }
      await loadLeads();
      if (action !== "save") {
        setSelected(null);
        setDraft(null);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Action failed.";
      setActionError(message);
      setNotice(message);
    } finally {
      setBusy("");
    }
  }

  const sentToday = leads.filter((lead) => lead.status === "Sent" && lead.sent_at?.slice(0, 10) === today).length;
  const drafts = leads.filter((lead) => lead.status === "Pending Review").length;
  const followUps = leads.filter((lead) => lead.status === "Follow Up").length;

  return (
    <main className="app-shell">
      <WorkspaceSidebar active="dashboard" compact />
      <WorkspaceSidebar active="dashboard" />

      <section className="content">
        <header className="page-header">
          <div>
            <p className="eyebrow">Outreach workspace</p>
            <h1>Lead discovery</h1>
          </div>
          {notice && <div className="notice">{notice}</div>}
        </header>

        <section className="stats-grid">
          <article className="stat-card"><span>Total leads</span><strong>{totalLeads}</strong></article>
          <article className="stat-card"><span>Drafts awaiting review</span><strong>{drafts}</strong></article>
          <article className="stat-card"><span>Follow-ups</span><strong>{followUps}</strong></article>
          <article className="stat-card"><span>Sent today</span><strong>{sentToday} / 30</strong></article>
        </section>

        <section className="discovery-panel">
          <div className="panel-heading">
            <div><p className="eyebrow">Find private firms</p><h2>Discovery</h2></div>
            <div className="segmented">
              <button className={importMode === "osm" ? "active" : ""} onClick={() => setImportMode("osm")}>OpenStreetMap</button>
              <button className={importMode === "google" ? "active" : ""} onClick={() => setImportMode("google")}>Google Places</button>
              <button className={importMode === "import" ? "active" : ""} onClick={() => setImportMode("import")}>Import CSV/JSON</button>
            </div>
          </div>
          {importMode !== "import" ? (
            <div className="discovery-form">
              <label>Niche<select value={niche} onChange={(event) => setNiche(event.target.value)}>
                <option>All niches</option><option>Real estate developer</option><option>Civil engineering or surveying firm</option>
                <option>Environmental consultancy</option><option>AgriTech</option>
                <option>Climate risk and insurtech</option><option>WebGIS startup</option>
                <option>Remote sensing & photogrammetry</option><option>Environmental / agritech</option>
              </select></label>
              <label>Country
                <select value={city} onChange={(event) => setCity(event.target.value)}>
                  <option>United Kingdom</option><option>Ireland</option>
                  <option>United States</option><option>Canada</option>
                  <option>Australia</option><option>New Zealand</option>
                  <option>Nigeria</option><option>Ghana</option><option>Kenya</option>
                  <option>South Africa</option><option>Uganda</option><option>Zambia</option>
                  <option>Zimbabwe</option><option>Botswana</option><option>Namibia</option>
                  <option>India</option><option>Pakistan</option><option>Singapore</option>
                  <option>Philippines</option><option>Jamaica</option><option>Barbados</option>
                  <option>Trinidad and Tobago</option><option>Bahamas</option>
                  <option>Belize</option><option>Malta</option><option>Cyprus</option>
                  <option>Fiji</option><option>Papua New Guinea</option>
                  <option>Sierra Leone</option><option>Liberia</option><option>Cameroon</option>
                  <option>Rwanda</option>
                </select>
              </label>
              <button className="primary-button" onClick={discover} disabled={Boolean(busy)}>{busy || "Discover firms"}</button>
            </div>
          ) : (
            <div className="discovery-form import-form">
              <label>CSV or JSON lead data<textarea value={importText} onChange={(event) => setImportText(event.target.value)} placeholder={'company_name,website,country,city,email,latitude,longitude\nAcme Spatial,https://acme.com,UK,London,...'} /></label>
              <button className="primary-button" onClick={discover} disabled={Boolean(busy)}>{busy || "Import leads"}</button>
            </div>
          )}
          {importMode === "osm" && (
            <p className="data-source-note">OSM provides firm locations and websites and may leave email fields blank for enrichment.</p>
          )}
        </section>

        <section className="filters">
          <label>Region priority<select value={region} onChange={(event) => setRegion(event.target.value)}>
            <option value="">All regions</option><option>Europe</option><option>North America</option><option>Other English-Speaking</option>
          </select></label>
          <label>Segment<select value={segment} onChange={(event) => setSegment(event.target.value)}>
            <option value="">All segments</option><option>Real Estate/PropTech</option><option>Engineering/EIA</option><option>WebGIS/SaaS</option><option>AgriTech/Climate</option>
            <option>Remote Sensing/Photogrammetry</option><option>Environmental/Agritech</option>
          </select></label>
          <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {[
              ["New","New"],
              ["Pending Review","Pending Review"],
              ["Failed","Failed"],
              ["Invalid Email","Invalid Email"],
              ["Follow Up","Follow Up"],
              ["Sent","Sent"],
              ["Replied","Replied"],
              ["Skipped","Skipped"],
              ["Needs Enrichment","Needs Enrichment"],
            ].map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </section>

        <section className="lead-table-card">
          <div className="table-head"><h2>Leads</h2><span>{totalLeads} records</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Company</th><th>Region</th><th>Segment</th><th>Status</th><th>Audit</th><th></th></tr></thead>
              <tbody>{leads.map((lead) => (
                <tr key={lead.id}>
                  <td><strong>{lead.company_name}</strong><small>{lead.city || lead.country}</small></td>
                  <td>{lead.region_priority}</td><td>{lead.segment}</td>
                  <td><span className={`status ${lead.status.toLowerCase().replace(" ", "-")}`}>{lead.status}</span></td>
                  <td>{lead.gis_audit_summary ? "Complete" : "Not run"}</td>
                  <td>
                    {lead.status === "Sent" || lead.status === "Replied" || lead.status === "Skipped" || lead.status === "Failed"
                      ? <span className="table-muted-action">Closed</span>
                      : <button className="table-button" onClick={() => openLead(lead)}>Review</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
            {!leads.length && <div className="empty">No leads match these filters.</div>}
          </div>
          {totalLeads > 0 && (
            <div className="lead-pagination">
              <span>Showing {Math.min((page - 1) * pageSize + 1, totalLeads)}–{Math.min(page * pageSize, totalLeads)} of {totalLeads}</span>
              <div>
                <button className="secondary-button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1}>Previous</button>
                <span>Page {page} of {Math.max(1, Math.ceil(totalLeads / pageSize))}</span>
                <button className="secondary-button" onClick={() => setPage((current) => Math.min(Math.ceil(totalLeads / pageSize), current + 1))} disabled={page >= Math.ceil(totalLeads / pageSize)}>Next</button>
              </div>
            </div>
          )}
          {importMode === "osm" && (
            <div className="results-attribution">Data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></div>
          )}
        </section>
      </section>

      {selected && draft && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
          <aside className="review-panel">
            <div className="review-header">
              <div><p className="eyebrow">Lead review</p><h2>{draft.company_name}</h2></div>
              <button className="icon-button" aria-label="Close" onClick={() => setSelected(null)}>×</button>
            </div>
            <div className="review-tabs" role="tablist">
              <button className={reviewTab === "details" ? "active" : ""} onClick={() => setReviewTab("details")} role="tab">Details & draft</button>
              <button className={reviewTab === "conversation" ? "active" : ""} onClick={() => setReviewTab("conversation")} role="tab">Conversation <span>{messages.length}</span></button>
            </div>

            {reviewTab === "details" ? (
              <>
                <div className="review-meta">
                  <a href={draft.website} target="_blank" rel="noreferrer">{draft.website}</a>
                  <span>{draft.city || "City not set"} · {draft.country}</span>
                  <div className="audit-box"><strong>Mini GIS audit</strong><p>{draft.gis_audit_summary || "Run the audit to generate a spatial observation."}</p></div>
                </div>
                <button className="secondary-button audit-button" onClick={auditLead} disabled={Boolean(busy)}>{busy || "Run / regenerate mini audit"}</button>
                <div className="review-form">
                  <label>Recipient email<input value={draft.email ?? ""} onChange={(event) => setDraft({ ...draft, email: event.target.value })} placeholder="name@company.com" /></label>
                  <label>Subject<input value={draft.email_subject ?? ""} onChange={(event) => setDraft({ ...draft, email_subject: event.target.value })} /></label>
                  <label>Email body<textarea className="email-body" value={draft.email_body ?? ""} onChange={(event) => setDraft({ ...draft, email_body: event.target.value })} /></label>
                  <div className="follow-up-draft">
                    <div className="follow-up-heading">
                      <strong>Follow-up</strong>
                      <span className={`status ${followUpAvailable ? "pending-review" : "needs-enrichment"}`}>
                        {followUpAvailable ? "Follow Up available" : "Available after 4 working days"}
                      </span>
                    </div>
                    {followUpAvailable && (
                      <>
                        <label>Follow-up subject
                          <input value={draft.follow_up_subject ?? ""} onChange={(event) => setDraft({ ...draft, follow_up_subject: event.target.value })} placeholder="Generated after the initial email is sent" />
                        </label>
                        <label>Follow-up email
                          <textarea value={draft.follow_up_body ?? ""} onChange={(event) => setDraft({ ...draft, follow_up_body: event.target.value })} placeholder="Gemini will draft this from the original email and reply thread." />
                        </label>
                        <div className="follow-up-actions">
                          <button className="secondary-button" onClick={() => leadAction("generate_followup")} disabled={Boolean(busy)}>Generate Follow-up</button>
                          <button className="primary-button" onClick={() => leadAction("approve_followup")} disabled={Boolean(busy) || !draft.follow_up_body || sendPaused}>{sendPaused ? "Sending paused" : "Approve & Send Follow-up"}</button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div className="review-actions">
                  {actionError && <div className="action-error" role="alert">{actionError}</div>}
                  <button className="danger-button" onClick={() => leadAction("skip")} disabled={Boolean(busy)}>Skip / Disqualify</button>
                  <div><button className="secondary-button" onClick={() => leadAction("save")} disabled={Boolean(busy)}>Save Draft</button><button className="primary-button" onClick={() => leadAction("approve")} disabled={Boolean(busy) || sendPaused}>{sendPaused ? "Sending paused" : "Approve & Send"}</button></div>
                </div>
              </>
            ) : (
              <div className="conversation">
                <div className="thread">
                  {messages.length ? messages.map((message) => (
                    <article key={message.id} className={`message ${message.direction}`}>
                      <div className="message-meta">
                        <strong>{message.direction === "outbound" ? "You" : draft.company_name}</strong>
                        <time>{new Date(message.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>
                      </div>
                      <h3>{message.subject}</h3>
                      <p>{message.body}</p>
                    </article>
                  )) : (
                    <div className="empty-thread">
                      <strong>No messages yet</strong>
                      <span>The initial email and replies will appear here.</span>
                    </div>
                  )}
                </div>
                <div className="reply-box">
                  <label htmlFor="reply-body">Reply as {draft.email || "recipient"}</label>
                  <textarea id="reply-body" value={replyBody} onChange={(event) => setReplyBody(event.target.value)} placeholder="Write a reply..." />
                  <div className="reply-actions">
                    <span>{replyBody.trim().length} characters</span>
                    <button className="primary-button" onClick={sendReply} disabled={!replyBody.trim() || Boolean(busy)}>{busy || "Send Reply"}</button>
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
