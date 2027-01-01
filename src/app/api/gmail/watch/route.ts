import { NextRequest, NextResponse } from "next/server";
import { createGmailClient } from "@/lib/gmail";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(request: NextRequest) {
  const secret = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim()
    || request.headers.get("x-cron-secret")?.trim();
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const topicName = process.env.GOOGLE_PUBSUB_TOPIC?.trim();
  if (!topicName) return NextResponse.json({ error: "GOOGLE_PUBSUB_TOPIC is not configured." }, { status: 503 });

  try {
    const gmail = createGmailClient();
    const result = await gmail.users.watch({
      userId: "me",
      requestBody: {
        topicName,
        labelIds: ["INBOX"],
      },
    });

    const supabase = getSupabaseAdmin();
    if (supabase && result.data.historyId) {
      await supabase.from("settings").update({ gmail_history_id: result.data.historyId }).eq("id", 1);
    }

    return NextResponse.json({
      watching: true,
      historyId: result.data.historyId,
      expiration: result.data.expiration,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail watch failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
