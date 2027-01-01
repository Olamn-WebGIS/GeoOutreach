import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { containsOutreachPlaceholder } from "@/config/outreach-playbook";
import { createMailer, getMailerConfig, isMailerConfigured } from "@/lib/mailer";
import { verifyEmail } from "@/lib/verifyEmail";

export async function GET(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ configured: false, leads: [], settings: null });
  const region = request.nextUrl.searchParams.get("region");
  const segment = request.nextUrl.searchParams.get("segment");
  const status = request.nextUrl.searchParams.get("status");
  const limit = Math.min(5000, Math.max(1, Number(request.nextUrl.searchParams.get("limit") || "500")));
  const offset = Math.max(0, Number(request.nextUrl.searchParams.get("offset") || "0"));
  let query = supabase.from("leads").select("*", { count: "exact" }).order("created_at", { ascending: false });
  if (region) query = query.eq("region_priority", region);
  if (segment) query = query.eq("segment", segment);
  if (status) {
    const statuses = status.split(",").map((value) => value.trim()).filter(Boolean);
    if (statuses.length > 1) query = query.in("status", statuses);
    else query = query.eq("status", status);
  }
  const { data, error, count } = await query.range(offset, offset + limit - 1);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ configured: true, leads: data ?? [], total: count ?? data?.length ?? 0 });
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
    const { data: lead } = await supabase.from("leads").select("*").eq("id", body.id).single();
    if (!lead?.email) return NextResponse.json({ error: "Lead has no recipient email." }, { status: 400 });
    const followUpEmailVerification = lead.email_verified_at
      ? { status: lead.email_status, reason: lead.email_verification_reason || "" }
      : await verifyEmail(lead.email);
    if (followUpEmailVerification.status !== "valid") {
      await supabase.from("leads").update({
        email_status: followUpEmailVerification.status,
        email_verification_reason: followUpEmailVerification.reason,
        email_verified_at: new Date().toISOString(),
        status: "Invalid Email",
      }).eq("id", body.id);
      return NextResponse.json({ error: `Email not approved for sending: ${followUpEmailVerification.reason}` }, { status: 400 });
    }
    const { data: sendSettings } = await supabase
      .from("settings")
      .select("daily_limit,hourly_limit,sender_name,sender_email")
      .eq("id", 1)
      .maybeSingle();
    const now = new Date();
    const dailyLimit = Math.min(30, Math.max(1, Number(sendSettings?.daily_limit ?? 30)));
    const hourlyLimit = Math.min(3, Math.max(1, Number(sendSettings?.hourly_limit ?? 3)));
    const rollingDay = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const rollingHour = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    const { count: sentDay } = await supabase.from("leads").select("id", { count: "exact", head: true }).eq("status", "Sent").gte("sent_at", rollingDay);
    const { count: sentHour } = await supabase.from("leads").select("id", { count: "exact", head: true }).eq("status", "Sent").gte("sent_at", rollingHour);
    if ((sentDay ?? 0) >= dailyLimit) return NextResponse.json({ error: `Daily sending limit reached (${dailyLimit}/day).`, status: "Failed" }, { status: 429 });
    if ((sentHour ?? 0) >= hourlyLimit) return NextResponse.json({ error: `Hourly sending limit reached (${hourlyLimit}/hour).`, status: "Failed" }, { status: 429 });

    const mailerConfig = getMailerConfig(sendSettings?.sender_name);
    if (!isMailerConfigured(mailerConfig)) return NextResponse.json({ error: "Gmail SMTP is not configured." }, { status: 503 });
    const transporter = createMailer(mailerConfig);
    const previous = await supabase
      .from("email_messages")
      .select("message_id")
      .eq("lead_id", body.id)
      .not("message_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const previousMessageId = previous.data?.message_id || null;
    try {
      const sent = await transporter.sendMail({
        from: mailerConfig.from,
        to: lead.email,
        subject,
        text: followUpBody,
        ...(previousMessageId ? { inReplyTo: previousMessageId, references: previousMessageId } : {}),
      });
      await supabase.from("email_messages").insert({
        lead_id: body.id,
        direction: "outbound",
        from_email: sendSettings?.sender_email || mailerConfig.user,
        to_email: lead.email,
        subject,
        body: followUpBody,
        message_id: sent.messageId || null,
        in_reply_to: previousMessageId,
      });
      const sentAt = now.toISOString();
      await supabase.from("leads").update({
        status: "Sent",
        sent_at: sentAt,
        follow_up_subject: subject,
        follow_up_body: followUpBody,
        follow_up_status: "Sent",
        follow_up_sent_at: sentAt,
      }).eq("id", body.id);
      return NextResponse.json({ ok: true, sentImmediately: true });
    } catch (sendError) {
      const message = sendError instanceof Error ? sendError.message : "Unknown SMTP error";
      await supabase.from("leads").update({
        status: "Failed",
        follow_up_status: "Skipped",
        notes: `${lead.notes ? `${lead.notes}\n` : ""}Follow-up send failed: ${message}`,
      }).eq("id", body.id);
      return NextResponse.json({ error: `Follow-up send failed: ${message}`, status: "Failed" }, { status: 502 });
    }
  }

  if (body.action === "approve") {
    const email = String(body.fields?.email ?? "").trim();
    const emailVerification = await verifyEmail(email);
    if (!email || emailVerification.status !== "valid") {
      await supabase.from("leads").update({
        email_status: emailVerification.status,
        email_verification_reason: emailVerification.reason,
        email_verified_at: new Date().toISOString(),
        status: "Invalid Email",
      }).eq("id", body.id);
      return NextResponse.json({ error: `Email not approved for sending: ${emailVerification.reason}` }, { status: 400 });
    }
    const bodyText = String(body.fields?.email_body ?? "");
    const subjectText = String(body.fields?.email_subject ?? "");
    if (containsOutreachPlaceholder(`${subjectText}\n${bodyText}`)) {
      return NextResponse.json({ error: "Remove unreplaced placeholders before approving this email." }, { status: 400 });
    }

    const { data: sendSettings } = await supabase
      .from("settings")
      .select("daily_limit,hourly_limit,interval_minutes,sender_name,sender_email")
      .eq("id", 1)
      .maybeSingle();
    const dailyLimit = Math.min(30, Math.max(1, Number(sendSettings?.daily_limit ?? 30)));
    const hourlyLimit = Math.min(3, Math.max(1, Number(sendSettings?.hourly_limit ?? 3)));
    const now = new Date();
    const rollingDay = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const rollingHour = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    const { count: sentDay } = await supabase
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("status", "Sent")
      .gte("sent_at", rollingDay);
    const { count: sentHour } = await supabase
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("status", "Sent")
      .gte("sent_at", rollingHour);
    if ((sentDay ?? 0) >= dailyLimit) {
      return NextResponse.json({ error: `Daily sending limit reached (${dailyLimit}/day). Sending will resume after the rolling 24-hour window reset.` }, { status: 429 });
    }
    if ((sentHour ?? 0) >= hourlyLimit) {
      return NextResponse.json({ error: `Hourly sending limit reached (${hourlyLimit}/hour). Sending is paused until the rolling hour resets.` }, { status: 429 });
    }

    const mailerConfig = getMailerConfig(sendSettings?.sender_name);
    if (!isMailerConfigured(mailerConfig)) {
      return NextResponse.json({ error: "Gmail SMTP is not configured." }, { status: 503 });
    }
    const transporter = createMailer(mailerConfig);
    try {
      const sent = await transporter.sendMail({
        from: mailerConfig.from,
        to: email,
        subject: subjectText,
        text: bodyText,
      });
      await supabase.from("email_messages").insert({
        lead_id: body.id,
        direction: "outbound",
        from_email: sendSettings?.sender_email || mailerConfig.user,
        to_email: email,
        subject: subjectText,
        body: bodyText,
        message_id: sent.messageId || null,
        in_reply_to: null,
      });
      const sentAt = now.toISOString();
      const sentFields = {
        status: "Sent",
        sent_at: sentAt,
        scheduled_for: sentAt,
        email_status: emailVerification.status,
        email_verification_reason: emailVerification.reason,
        email_verified_at: new Date().toISOString(),
        follow_up_at: new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000).toISOString(),
        follow_up_status: "Not Scheduled",
      };
      const { data: sentLead, error: sentError } = await supabase
        .from("leads")
        .update(sentFields)
        .eq("id", body.id)
        .select("id,status,sent_at")
        .single();
      if (sentError) throw sentError;
      return NextResponse.json({ ok: true, sentImmediately: true, lead: sentLead });
    } catch (sendError) {
      const message = sendError instanceof Error ? sendError.message : "Unknown SMTP error";
      await supabase.from("leads").update({
        status: "Failed",
        notes: `${String(body.fields?.notes ?? "").trim()}${String(body.fields?.notes ?? "").trim() ? "\n" : ""}Send failed: ${message}`,
      }).eq("id", body.id);
      return NextResponse.json({ error: `Email send failed: ${message}`, sentImmediately: false, status: "Failed" }, { status: 502 });
    }
  }

  const fields = body.fields ?? {};
  const allowed = ["company_name","decision_maker_name","decision_maker_title","email","email_subject","email_body","notes","gis_audit_summary","follow_up_subject","follow_up_body","follow_up_at","follow_up_status"];
  const update: Record<string, unknown> = {};
  for (const key of allowed) if (key in fields) update[key] = fields[key];
  if (body.action === "save") {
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
