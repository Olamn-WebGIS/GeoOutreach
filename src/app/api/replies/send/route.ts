import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createMailer, getMailerConfig, isMailerConfigured } from "@/lib/mailer";

function cleanReSubject(subject: string): string {
  let clean = subject.trim();
  while (/^re:\s*/i.test(clean)) clean = clean.replace(/^re:\s*/i, "").trim();
  return `Re: ${clean || "(No subject)"}`;
}

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { leadId, body } = await request.json() as { leadId?: string; body?: string };
  if (!leadId) return NextResponse.json({ error: "leadId is required." }, { status: 400 });
  if (!body?.trim()) return NextResponse.json({ error: "Reply body is required." }, { status: 400 });

  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .select("*")
    .eq("id", leadId)
    .single();
  if (leadError || !lead) return NextResponse.json({ error: "Lead not found." }, { status: 404 });
  if (!lead.email) return NextResponse.json({ error: "Lead has no recipient email." }, { status: 400 });

  const { data: settingsRows } = await supabase.from("settings").select("*").eq("id", 1).limit(1);
  const settings = settingsRows?.[0];
  const mailerConfig = getMailerConfig(settings?.sender_name);
  if (!isMailerConfigured(mailerConfig)) {
    return NextResponse.json({ error: "Gmail SMTP is not configured." }, { status: 503 });
  }
  const fromEmail = process.env.SMTP_FROM?.trim() || settings?.sender_email?.trim() || mailerConfig.user;

  const { data: thread, error: threadError } = await supabase
    .from("email_messages")
    .select("message_id,subject,created_at")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (threadError) return NextResponse.json({ error: threadError.message }, { status: 500 });

  const latest = thread?.[0];
  const originalSubject = latest?.subject || lead.email_subject || `(GIS collaboration for ${lead.company_name})`;
  const replySubject = cleanReSubject(originalSubject);
  const previousMessageId = latest?.message_id || null;
  const references = (thread ?? [])
    .map((message) => message.message_id)
    .filter((messageId): messageId is string => Boolean(messageId))
    .reverse()
    .join(" ");

  const transporter = createMailer(mailerConfig);

  try {
    const sent = await transporter.sendMail({
      from: mailerConfig.from,
      to: lead.email,
      subject: replySubject,
      text: body.trim(),
      ...(previousMessageId ? { inReplyTo: previousMessageId, references: references || previousMessageId } : {}),
    });

    const { error: insertError } = await supabase.from("email_messages").insert({
      lead_id: leadId,
      direction: "outbound",
      from_email: fromEmail,
      to_email: lead.email,
      subject: replySubject,
      body: body.trim(),
      message_id: sent.messageId || null,
      in_reply_to: previousMessageId,
    });
    if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

    const { data: messages } = await supabase
      .from("email_messages")
      .select("*")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: true });
    return NextResponse.json({ sent: true, messages: messages ?? [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown SMTP error";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
