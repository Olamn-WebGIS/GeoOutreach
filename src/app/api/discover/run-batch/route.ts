import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

interface BatchPreset {
  niche: string;
  region: string;
  cityOrKeywords: string;
}

function getPresets(request: NextRequest): BatchPreset[] {
  const niches = (process.env.DISCOVERY_NICHES || "Real estate developer,Civil engineering,WebGIS,AgriTech,Remote sensing & photogrammetry,Environmental / agritech")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const cities = (process.env.DISCOVERY_CITIES || "Manchester,London,Dublin")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const region = request.nextUrl.searchParams.get("region") || "Europe";
  return cities.flatMap((city) => niches.map((niche) => ({ niche, region, cityOrKeywords: city })));
}

export async function POST(request: NextRequest) {
  const authorization = request.headers.get("authorization") || "";
  const secret = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const origin = process.env.GEOOUTREACH_URL?.replace(/\/$/, "") || request.nextUrl.origin;
  const internalHeaders: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.BASIC_AUTH_USERNAME && process.env.BASIC_AUTH_PASSWORD) {
    const basic = Buffer.from(`${process.env.BASIC_AUTH_USERNAME}:${process.env.BASIC_AUTH_PASSWORD}`).toString("base64");
    internalHeaders.Authorization = `Basic ${basic}`;
  }
  const presets = getPresets(request);
  let inserted = 0;
  let audited = 0;
  let needsEnrichment = 0;
  let errors = 0;

  for (const preset of presets) {
    try {
      const discoveryResponse = await fetch(`${origin}/api/discover/osm`, {
        method: "POST",
        headers: internalHeaders,
        body: JSON.stringify(preset),
        signal: AbortSignal.timeout(90000),
      });
      const discovery = await discoveryResponse.json() as { inserted?: number; leads?: Array<{ website: string }>; error?: string };
      if (!discoveryResponse.ok) {
        errors++;
        continue;
      }
      inserted += discovery.inserted ?? 0;

      const websites = (discovery.leads ?? []).map((lead) => lead.website).filter(Boolean);
      if (!websites.length) continue;
      const { data: rows } = await supabase
        .from("leads")
        .select("id,website,email,status")
        .in("website", websites);
      for (const lead of rows ?? []) {
        if (!lead.email) {
          await supabase.from("leads").update({ status: "Needs Enrichment" }).eq("id", lead.id);
          needsEnrichment++;
          continue;
        }
        const auditResponse = await fetch(`${origin}/api/audit`, {
          method: "POST",
          headers: internalHeaders,
          body: JSON.stringify({ leadId: lead.id }),
          signal: AbortSignal.timeout(90000),
        });
        if (auditResponse.ok) audited++;
        else errors++;
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    } catch {
      errors++;
    }
  }

  return NextResponse.json({ inserted, audited, needsEnrichment, errors, presetsProcessed: presets.length });
}
