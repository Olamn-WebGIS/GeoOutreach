import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createGmailClient, decodeBase64Url, decodeMessageBody, extractEmailAddress, getHeader } from "@/lib/gmail";

function normalizeThreadId(value: string): string {
  return value.replace(/[<>]/g, "").trim();
}

async function verifyPubSubAuthorization(request: NextRequest): Promise<boolean> {
  const audience = process.env.GOOGLE_PUBSUB_AUDIENCE?.trim();
  if (!audience) return false;
  const authorization = request.headers.get("authorization");
  const token = authorization?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return false;
  try {
    const ticket = await new google.auth.OAuth2().verifyIdToken({ idToken: token, audience });
    return Boolean(ticket.getPayload());
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  const authorized = await verifyPubSubAuthorization(request);
  if (process.env.GOOGLE_PUBSUB_AUDIENCE && !authorized) {
    return NextResponse.json({ error: "Unauthorized Pub/Sub push." }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REFRESH_TOKEN) {
    return NextResponse.json({ error: "Gmail OAuth credentials are not configured." }, { status: 503 });
  }

  let payload: { message?: { data?: string }; historyId?: string } = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  let notificationHistoryId = payload.historyId;
  if (payload.message?.data) {
    try {
      const decoded = JSON.parse(decodeBase64Url(payload.message.data)) as { historyId?: string; emailAddress?: string };
      notificationHistoryId = decoded.historyId || notificationHistoryId;
    } catch {
      return NextResponse.json({ error: "Invalid Pub/Sub message data." }, { status: 400 });
    }
  }

  const { data: settings } = await supabase
    .from("settings")
    .select("gmail_history_id")
    .eq("id", 1)
    .maybeSingle();

  try {
    const gmail = createGmailClient();
    let startHistoryId = settings?.gmail_history_id || notificationHistoryId;
    if (!startHistoryId) {
      const profile = await gmail.users.getProfile({ userId: "me" });
      startHistoryId = profile.data.historyId || null;
    }

    const historyResponse = startHistoryId
      ? await gmail.users.history.list({
          userId: "me",
          startHistoryId,
          historyTypes: ["messageAdded"],
          labelId: "INBOX",
        })
      : { data: { history: [] } };

    const messageIds = new Set<string>();
    for (const record of historyResponse.data.history ?? []) {
      for (const message of record.messagesAdded ?? []) {
        if (message.message?.id) messageIds.add(message.message.id);
      }
    }

    if (messageIds.size === 0) {
      const recent = await gmail.users.messages.list({
        userId: "me",
        labelIds: ["INBOX"],
        q: "newer_than:1h",
        maxResults: 100,
      });
      for (const message of recent.data.messages ?? []) {
        if (message.id) messageIds.add(message.id);
      }
    }

    const { data: outboundMessages } = await supabase
      .from("email_messages")
      .select("lead_id,message_id")
      .eq("direction", "outbound")
      .not("message_id", "is", null);

    const outbound = (outboundMessages ?? []).filter((row) => row.message_id);
    let received = 0;
    let ignored = 0;

    for (const gmailMessageId of messageIds) {
      const message = await gmail.users.messages.get({
        userId: "me",
        id: gmailMessageId,
        format: "full",
      });
      const headers = message.data.payload?.headers ?? [];
      const fromValue = getHeader(headers, "From");
      const senderEmail = extractEmailAddress(fromValue);
      const subject = getHeader(headers, "Subject") || "(No subject)";
      const inReplyTo = getHeader(headers, "In-Reply-To");
      const references = getHeader(headers, "References");
      const rfcMessageId = getHeader(headers, "Message-ID");
      const threadReferences = [inReplyTo, references, rfcMessageId].join(" ");
      const body = decodeMessageBody(message.data.payload);

      if (!senderEmail) {
        ignored++;
        continue;
      }

      let matchedLeadId: string | null = null;
      for (const stored of outbound) {
        const storedId = normalizeThreadId(stored.message_id || "");
        if (storedId && threadReferences.includes(storedId)) {
          matchedLeadId = stored.lead_id;
          break;
        }
      }

      if (!matchedLeadId) {
        ignored++;
        continue;
      }

      const { data: lead } = await supabase
        .from("leads")
        .select("id,email")
        .eq("id", matchedLeadId)
        .maybeSingle();
      if (!lead || lead.email?.toLowerCase() !== senderEmail) {
        ignored++;
        continue;
      }

      const storedMessageId = rfcMessageId ? normalizeThreadId(rfcMessageId) : `gmail:${gmailMessageId}`;
      const { data: duplicate } = await supabase
        .from("email_messages")
        .select("id")
        .eq("message_id", storedMessageId)
        .limit(1)
        .maybeSingle();
      if (duplicate) {
        ignored++;
        continue;
      }

      const { error: insertError } = await supabase.from("email_messages").insert({
        lead_id: lead.id,
        direction: "inbound",
        from_email: senderEmail,
        to_email: process.env.SMTP_USER || "",
        subject,
        body,
        message_id: storedMessageId,
        in_reply_to: normalizeThreadId(inReplyTo) || null,
      });
      if (insertError) {
        ignored++;
        continue;
      }

      await supabase.from("leads").update({ status: "Replied" }).eq("id", lead.id);
      received++;
    }

    if (notificationHistoryId) {
      await supabase.from("settings").update({ gmail_history_id: notificationHistoryId }).eq("id", 1);
    }

    return NextResponse.json({ received, ignored, historyId: notificationHistoryId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail webhook processing failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
