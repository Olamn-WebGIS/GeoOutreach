import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { containsOutreachPlaceholder, outreachPlaybook } from "@/config/outreach-playbook";

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const body = await request.json() as { leadId?: string };
  if (!body.leadId) return NextResponse.json({ error: "leadId is required." }, { status: 400 });

  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .select("*")
    .eq("id", body.leadId)
    .single();
  if (leadError || !lead) return NextResponse.json({ error: "Lead not found." }, { status: 404 });
  if (lead.status === "Replied") return NextResponse.json({ skipped: "Lead already replied; follow-up not created." });

  const { data: thread, error: threadError } = await supabase
    .from("email_messages")
    .select("direction,subject,body,created_at")
    .eq("lead_id", lead.id)
    .order("created_at", { ascending: true });
  if (threadError) return NextResponse.json({ error: threadError.message }, { status: 500 });

  const messages = thread ?? [];
  const latestOutbound = [...messages].reverse().find((message) => message.direction === "outbound");
  const previousEmail = latestOutbound?.body || lead.email_body;
  const originalSubject = latestOutbound?.subject || lead.email_subject || `GIS collaboration for ${lead.company_name}`;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "GEMINI_API_KEY is not configured." }, { status: 503 });

  const prompt = `Generate a concise first follow-up email for a B2B cold outreach thread.

Company: ${lead.company_name}
Niche: ${lead.segment || "Geospatial services"}
Decision maker: ${lead.decision_maker_name || "the relevant team"}
Original subject: ${originalSubject}
Previous email: ${previousEmail || "No previous email body available"}
Spatial context: ${lead.gis_audit_summary || "No verified spatial context"}
Portfolio: ${outreachPlaybook.portfolioUrl}
Sender: Adeoye Favour Olamilekan — Remote Sensing, GIS & WebGIS Developer

Rules:
- Write 45-65 words.
- Reference the previous email naturally.
- Add one useful new angle; do not repeat the original email.
- Be polite and low pressure.
- Do not invent facts or cite unverified spatial findings.
- Do not use placeholders or brackets.
- Subject must be under 50 characters and not duplicate Re: unnecessarily.
- Return valid JSON with keys subject and body.
- End the body exactly with:
Adeoye Favour Olamilekan — Remote Sensing, GIS & WebGIS Developer`;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
    const responseText = await response.text();
    if (!response.ok) {
      return NextResponse.json({ error: `Gemini follow-up failed (${response.status}): ${responseText.slice(0, 1000)}` }, { status: 502 });
    }
    const result = JSON.parse(responseText) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const generatedText = result.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const generated = JSON.parse(generatedText.replace(/^```json\s*/i, "").replace(/```$/, "")) as { subject?: string; body?: string };
    const subject = String(generated.subject || `Following up — ${lead.company_name}`).slice(0, 49);
    const bodyText = String(generated.body || "").trim();
    if (!bodyText || containsOutreachPlaceholder(`${subject}\n${bodyText}`)) {
      return NextResponse.json({ error: "Gemini returned a placeholder or incomplete follow-up. Please retry." }, { status: 502 });
    }

    const { error: updateError } = await supabase.from("leads").update({
      follow_up_subject: subject,
      follow_up_body: bodyText,
      follow_up_status: "Pending Review",
      status: "Pending Review",
    }).eq("id", lead.id);
    if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
    return NextResponse.json({
      leadId: lead.id,
      subject,
      body: bodyText,
      status: "Pending Review",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Gemini follow-up error";
    return NextResponse.json({ error: `Gemini follow-up failed: ${message}` }, { status: 502 });
  }
}
