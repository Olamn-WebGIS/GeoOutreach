import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hasMxRecord } from "@/lib/email";
import { containsOutreachPlaceholder } from "@/config/outreach-playbook";

export async function GET(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ configured: false, leads: [], settings: null });
  const region = request.nextUrl.searchParams.get("region");
  const segment = request.nextUrl.searchParams.get("segment");
  const status = request.nextUrl.searchParams.get("status");
  let query = supabase.from("leads").select("*").order("created_at", { ascending: false });
  if (region) query = query.eq("region_priority", region);
  if (segment) query = query.eq("segment", segment);
  if (status) {
    const statuses = status.split(",").map((value) => value.trim()).filter(Boolean);
    if (statuses.length > 1) query = query.in("status", statuses);
    else query = query.eq("status", status);
  }
  const { data, error } = await query.limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ configured: true, leads: data ?? [] });
}

export async function PATCH(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const body = await request.json() as { id?: string; action?: "save"|"skip"|"approve"|"approve_followup"|"generate_followup"; fields?: Record<string, unknown> };
  if (!body.id) return NextResponse.json({ error: "id is required." }, { status: 400 });

  if (body.action === "skip") {
    const { error } = await supabase.from("leads").update({ status: "Skipped" }).eq("id", body.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "generate_followup") {
    const origin = process.env.GEOOUTREACH_URL?.replace(/\/$/, "") || request.nextUrl.origin;
    const response = await fetch(`${origin}/api/followups/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId: body.id }),
    });
    const result = await response.json();
    if (!response.ok) return NextResponse.json(result, { status: response.status });
    return NextResponse.json(result);
  }

  if (body.action === "approve_followup") {
    const subject = String(body.fields?.follow_up_subject ?? "").trim();
    const followUpBody = String(body.fields?.follow_up_body ?? "").trim();
    if (!subject || !followUpBody) {
      return NextResponse.json({ error: "Follow-up subject and body are required." }, { status: 400 });
    }
    if (containsOutreachPlaceholder(`${subject}\n${followUpBody}`)) {
      return NextResponse.json({ error: "Remove unreplaced placeholders before approving the follow-up." }, { status: 400 });
    }
    const { error } = await supabase.from("leads").update({
      follow_up_subject: subject,
      follow_up_body: followUpBody,
      follow_up_status: "Queued",
      status: "Follow Up",
    }).eq("id", body.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "approve") {
    const email = String(body.fields?.email ?? "").trim();
    if (!email || !(await hasMxRecord(email))) {
      return NextResponse.json({ error: "Recipient email is invalid or has no MX record." }, { status: 400 });
    }
    const bodyText = String(body.fields?.email_body ?? "");
    const subjectText = String(body.fields?.email_subject ?? "");
    if (containsOutreachPlaceholder(`${subjectText}\n${bodyText}`)) {
      return NextResponse.json({ error: "Remove unreplaced placeholders before approving this email." }, { status: 400 });
    }
  }

  const fields = body.fields ?? {};
  const allowed = ["company_name","decision_maker_name","decision_maker_title","email","email_subject","email_body","notes","gis_audit_summary","follow_up_subject","follow_up_body","follow_up_at","follow_up_status"];
  const update: Record<string, unknown> = {};
  for (const key of allowed) if (key in fields) update[key] = fields[key];
  if (body.action === "approve") {
    update.status = "Queued";
    update.scheduled_for = new Date().toISOString();
  } else if (body.action === "save") {
    update.status = "Pending Review";
  }

  const { data: saved, error } = await supabase
    .from("leads")
    .update(update)
    .eq("id", body.id)
    .select("id,status,scheduled_for")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, lead: saved });
}
