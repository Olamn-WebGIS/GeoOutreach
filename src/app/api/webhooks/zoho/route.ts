import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

function extractEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0].toLowerCase() : null;
}

function findFirstEmail(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const found = extractEmail(payload[key]);
    if (found) return found;
  }
  for (const nestedKey of ["sender", "from", "envelope", "mail"]) {
    const nested = payload[nestedKey];
    if (nested && typeof nested === "object") {
      const found = findFirstEmail(nested as Record<string, unknown>, keys);
      if (found) return found;
    }
  }
  return null;
}

function stripHtml(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const senderEmail = findFirstEmail(payload, [
    "fromAddress",
    "from_address",
    "from_email",
    "senderEmail",
    "sender_email",
    "mailFrom",
    "email",
    "address",
  ]);
  if (!senderEmail) return NextResponse.json({ ignored: true, reason: "Sender email not found." });

  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .select("id,email,status")
    .ilike("email", senderEmail)
    .limit(1)
    .maybeSingle();
  if (leadError) return NextResponse.json({ error: leadError.message }, { status: 500 });
  if (!lead) return NextResponse.json({ ignored: true, reason: "No matching lead." });

  const subjectValue = payload.subject ?? payload.Subject ?? payload.emailSubject;
  const bodyValue = payload.body ?? payload.text ?? payload.textBody ?? payload.htmlBody ?? payload.content;
  const messageIdValue = payload.messageId ?? payload.message_id ?? payload.MessageID ?? payload.messageID;
  const inReplyToValue = payload.inReplyTo ?? payload.in_reply_to ?? payload.InReplyTo;
  const subject = typeof subjectValue === "string" ? subjectValue : "(No subject)";
  const body = typeof bodyValue === "string"
    ? (/<[a-z][^>]*>/i.test(bodyValue) ? stripHtml(bodyValue) : bodyValue)
    : "";

  const { error: insertError } = await supabase.from("email_messages").insert({
    lead_id: lead.id,
    direction: "inbound",
    from_email: senderEmail,
    to_email: typeof payload.toAddress === "string"
      ? extractEmail(payload.toAddress) ?? ""
      : typeof payload.to_email === "string"
        ? extractEmail(payload.to_email) ?? ""
        : "",
    subject,
    body,
    message_id: typeof messageIdValue === "string" ? messageIdValue : null,
    in_reply_to: typeof inReplyToValue === "string" ? inReplyToValue : null,
  });
  if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

  const { error: updateError } = await supabase
    .from("leads")
    .update({ status: "Replied" })
    .eq("id", lead.id);
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });

  return NextResponse.json({ received: true, leadId: lead.id });
}
