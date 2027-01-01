export type RegionPriority = "North America" | "Europe" | "Other English-Speaking";
export type LeadSegment =
  | "Real Estate/PropTech"
  | "Engineering/EIA"
  | "WebGIS/SaaS"
  | "AgriTech/Climate"
  | "Remote Sensing/Photogrammetry"
  | "Environmental/Agritech";
export type LeadStatus = "New" | "Pending Review" | "Draft" | "Queued" | "Failed" | "Follow Up" | "Sent" | "Replied" | "Skipped" | "Needs Enrichment" | "Invalid Email";

export interface Lead {
  id: string;
  company_name: string;
  website: string;
  country: string;
  region_priority: RegionPriority;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  segment: LeadSegment;
  decision_maker_name: string | null;
  decision_maker_title: string | null;
  email: string | null;
  trigger_signal: string | null;
  spatial_bottleneck: string | null;
  gis_audit_summary: string | null;
  matched_proof_asset: string | null;
  email_subject: string | null;
  email_body: string | null;
  status: LeadStatus;
  scheduled_for: string | null;
  sent_at: string | null;
  notes: string | null;
  email_status: "pending" | "valid" | "invalid" | "catch_all" | "unknown";
  email_verification_reason: string | null;
  email_verified_at: string | null;
  follow_up_at: string | null;
  follow_up_subject: string | null;
  follow_up_body: string | null;
  follow_up_status: "Not Scheduled" | "Draft" | "Pending Review" | "Queued" | "Sent" | "Skipped" | null;
  follow_up_sent_at: string | null;
  created_at: string;
}

export interface Settings {
  id?: number;
  sender_name: string;
  sender_email: string;
  portfolio_url: string;
  daily_limit: number;
  hourly_limit: number;
  interval_minutes: number;
  sending_window_start: string;
  sending_window_end: string;
  default_followup_days: number;
}

export interface EmailMessage {
  id: string;
  lead_id: string;
  direction: "outbound" | "inbound";
  from_email: string;
  to_email: string;
  subject: string;
  body: string;
  message_id: string | null;
  in_reply_to: string | null;
  created_at: string;
}
