import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const leadId = request.nextUrl.searchParams.get("leadId");
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ configured: false, messages: [] });

  if (!leadId) {
    const { data: leads, error: leadsError } = await supabase
      .from("leads")
      .select("id,company_name,decision_maker_name,decision_maker_title,email,website,status,created_at,follow_up_at,follow_up_subject,follow_up_body,follow_up_status,follow_up_sent_at")
      .in("status", ["Sent", "Replied", "Follow Up"])
      .order("created_at", { ascending: false });
    if (leadsError) return NextResponse.json({ error: leadsError.message }, { status: 500 });

    const leadRows = leads ?? [];
    const ids = leadRows.map((lead) => lead.id);
    if (!ids.length) return NextResponse.json({ configured: true, conversations: [] });

    const { data: messages, error: messagesError } = await supabase
      .from("email_messages")
      .select("*")
      .in("lead_id", ids)
      .order("created_at", { ascending: true });
    if (messagesError) return NextResponse.json({ error: messagesError.message }, { status: 500 });

    const messageRows = messages ?? [];
    const conversations = leadRows
      .map((lead) => {
        const thread = messageRows
          .filter((message) => message.lead_id === lead.id)
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        if (!thread.length && lead.status !== "Sent" && lead.status !== "Replied") return null;
        return {
          lead,
          messages: thread,
          latestMessage: thread.at(-1) ?? null,
        };
      })
      .filter((conversation): conversation is NonNullable<typeof conversation> => Boolean(conversation))
      .sort((a, b) => {
        const aTime = a.latestMessage?.created_at ?? a.lead.created_at;
        const bTime = b.latestMessage?.created_at ?? b.lead.created_at;
        return bTime.localeCompare(aTime);
      });

    return NextResponse.json({ configured: true, conversations });
  }

  const { data, error } = await supabase
    .from("email_messages")
    .select("*")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ messages: data ?? [] });
}
