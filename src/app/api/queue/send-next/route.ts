import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isValidEmailFormat } from "@/lib/email";
import { createMailer, getMailerConfig, isMailerConfigured } from "@/lib/mailer";

function addWorkingDays(from: Date, days: number): Date {
  const result = new Date(from);
  let remaining = days;
  while (remaining > 0) {
    result.setDate(result.getDate() + 1);
    if (result.getDay() !== 0 && result.getDay() !== 6) remaining -= 1;
  }
  return result;
}

export async function GET(request: NextRequest) {
  const secret = request.headers.get("x-cron-secret") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const { data: settingsRows } = await supabase.from("settings").select("*").eq("id", 1).limit(1);
  const settings = settingsRows?.[0];
  const dailyLimit = Math.min(20, Number(settings?.daily_limit ?? 20));
  const intervalMinutes = Number(settings?.interval_minutes ?? 60);
  const start = settings?.sending_window_start ?? "09:00";
  const end = settings?.sending_window_end ?? "18:00";

  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  if (hhmm < start || hhmm > end) return NextResponse.json({ skipped: "Outside sending window", at: hhmm });

  const { data: dueFollowUps } = await supabase
    .from("leads")
    .select("id")
    .eq("status", "Sent")
    .not("follow_up_at", "is", null)
    .lte("follow_up_at", now.toISOString())
    .is("follow_up_body", null)
    .limit(3);
  if (dueFollowUps?.length) {
    const internalHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.BASIC_AUTH_USERNAME && process.env.BASIC_AUTH_PASSWORD) {
      const basic = Buffer.from(`${process.env.BASIC_AUTH_USERNAME}:${process.env.BASIC_AUTH_PASSWORD}`).toString("base64");
      internalHeaders.Authorization = `Basic ${basic}`;
    }
    for (const dueLead of dueFollowUps) {
      try {
        await fetch(`${process.env.GEOOUTREACH_URL?.replace(/\/$/, "") || request.nextUrl.origin}/api/followups/generate`, {
          method: "POST",
          headers: internalHeaders,
          body: JSON.stringify({ leadId: dueLead.id }),
          signal: AbortSignal.timeout(90000),
        });
      } catch {
        // Leave it due for retry on the next cron run.
      }
    }
  }

  const utcStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const { count: sentToday } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("status", "Sent")
    .gte("sent_at", utcStart);
  if ((sentToday ?? 0) >= dailyLimit) return NextResponse.json({ skipped: "Daily limit reached", sentToday: sentToday ?? 0 });

  const { data: recent } = await supabase
    .from("leads")
    .select("sent_at")
    .eq("status", "Sent")
    .not("sent_at", "is", null)
    .order("sent_at", { ascending: false })
    .limit(1);
  if (recent?.[0]?.sent_at) {
    const elapsed = now.getTime() - new Date(recent[0].sent_at).getTime();
    if (elapsed < intervalMinutes * 60 * 1000) {
      return NextResponse.json({ skipped: "Rate interval not elapsed", waitMinutes: Math.ceil((intervalMinutes * 60 * 1000 - elapsed) / 60000) });
    }

    const { data: approvedLead } = await supabase
      .from("leads")
      .select("id")
      .eq("status", "Approved")
      .order("scheduled_for", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (approvedLead) {
      await supabase.from("leads").update({ status: "Queued" }).eq("id", approvedLead.id);
    }
  }

  const { data: lead } = await supabase
    .from("leads")
    .select("*")
    .or("status.eq.Queued,follow_up_status.eq.Queued")
    .order("created_at", { ascending: true })
    .limit(1)
    .single();
  if (!lead) return NextResponse.json({ skipped: "No queued leads" });
  if (!lead.email || !isValidEmailFormat(lead.email)) {
    await supabase.from("leads").update({ status: "Pending Review", notes: `${lead.notes ? `${lead.notes}\n` : ""}Send skipped: invalid recipient email.` }).eq("id", lead.id);
    return NextResponse.json({ skipped: "Invalid recipient email", leadId: lead.id });
  }
  const mailerConfig = getMailerConfig(settings?.sender_name);
  if (!isMailerConfigured(mailerConfig)) {
    const message = "SMTP credentials are not configured.";
    await supabase.from("leads").update({ notes: `${lead.notes ? `${lead.notes}\n` : ""}${message}` }).eq("id", lead.id);
    return NextResponse.json({ skipped: message }, { status: 503 });
  }

  const transporter = createMailer(mailerConfig);

  try {
    const isFollowUp = lead.follow_up_status === "Queued";
    const subject = isFollowUp
      ? (lead.follow_up_subject || `Following up — ${lead.company_name}`)
      : (lead.email_subject || `GIS collaboration for ${lead.company_name}`);
    const text = isFollowUp
      ? (lead.follow_up_body || "")
      : (lead.email_body || "");
    const previousMessageId = isFollowUp
      ? (await supabase.from("email_messages").select("message_id").eq("lead_id", lead.id).not("message_id", "is", null).order("created_at", { ascending: false }).limit(1).single()).data?.message_id || null
      : null;
    const mailOptions: Record<string, unknown> = {
      from: mailerConfig.from,
      to: lead.email,
      subject,
      text,
    };
    if (previousMessageId) {
      mailOptions.inReplyTo = previousMessageId;
      mailOptions.references = previousMessageId;
    }
    const sent = await transporter.sendMail({
      ...mailOptions,
    } as Parameters<typeof transporter.sendMail>[0]);
    const messageId = sent.messageId || null;
    await supabase.from("email_messages").insert({
      lead_id: lead.id,
      direction: "outbound",
      from_email: settings?.sender_email || mailerConfig.user,
      to_email: lead.email,
      subject,
      body: text,
      message_id: messageId,
      in_reply_to: isFollowUp ? previousMessageId : null,
    });
    const update = isFollowUp
      ? { status: "Sent", sent_at: now.toISOString(), follow_up_status: "Sent", follow_up_sent_at: now.toISOString() }
      : {
          status: "Sent",
          sent_at: now.toISOString(),
          follow_up_at: addWorkingDays(now, settings?.default_followup_days ?? 4).toISOString(),
          follow_up_status: "Not Scheduled",
        };
    const { error } = await supabase.from("leads").update(update).eq("id", lead.id);
    if (error) throw error;
    return NextResponse.json({ sent: true, leadId: lead.id, recipient: lead.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown SMTP error";
    await supabase.from("leads").update({ notes: `${lead.notes ? `${lead.notes}\n` : ""}Send error: ${message}` }).eq("id", lead.id);
    return NextResponse.json({ sent: false, error: message, leadId: lead.id }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
