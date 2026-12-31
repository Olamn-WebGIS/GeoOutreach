import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const secret = request.headers.get("x-cron-secret") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const { count: queued } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .or("status.eq.Queued,follow_up_status.eq.Queued");
  const { count: failed } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("status", "Failed");
  const { data: latest } = await supabase
    .from("leads")
    .select("company_name,status,sent_at,notes")
    .not("sent_at", "is", null)
    .order("sent_at", { ascending: false })
    .limit(1);

  const { data: settings } = await supabase
    .from("settings")
    .select("daily_limit,interval_minutes,sending_window_start,sending_window_end")
    .eq("id", 1)
    .maybeSingle();

  return NextResponse.json({
    queued: queued ?? 0,
    failed: failed ?? 0,
    latestSent: latest?.[0] ?? null,
    smtpConfigured: Boolean(
      process.env.SMTP_HOST
      && process.env.SMTP_USER
      && process.env.SMTP_PASS
    ),
    settings: settings ?? null,
  });
}
