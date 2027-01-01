import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { Settings } from "@/types/lead";

export async function GET() {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ configured: false, settings: null });
  const { data, error } = await supabase.from("settings").select("*").eq("id", 1).single();
  if (error && error.code !== "PGRST116") return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ configured: true, settings: data ?? null });
}

export async function PUT(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const body = await request.json() as Settings;
  const dailyLimit = Math.min(30, Math.max(1, Number(body.daily_limit)));
  const intervalMinutes = Math.max(1, Number(body.interval_minutes));
  const { data, error } = await supabase.from("settings").upsert({
    id: 1,
    sender_name: body.sender_name,
    sender_email: body.sender_email,
    portfolio_url: body.portfolio_url,
    daily_limit: dailyLimit,
    hourly_limit: Math.min(3, Math.max(1, Number(body.hourly_limit ?? 3))),
    interval_minutes: intervalMinutes,
    sending_window_start: body.sending_window_start ?? "09:00",
    sending_window_end: body.sending_window_end ?? "18:00",
    default_followup_days: Math.max(1, Number(body.default_followup_days ?? 4)),
  }).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ settings: data });
}
