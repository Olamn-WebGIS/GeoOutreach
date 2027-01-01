import { NextRequest, NextResponse } from "next/server";
import Papa from "papaparse";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isPrivateFirm, normalizeDomain } from "@/lib/private-firm";
import { LeadSegment, RegionPriority } from "@/types/lead";
import { verifyEmailBasic } from "@/lib/verifyEmail";

interface GooglePlace {
  displayName?: { text?: string };
  websiteUri?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
}

interface ImportedLeadRow {
  company_name: string;
  website: string;
  country: string;
  region_priority: RegionPriority;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  segment: LeadSegment;
  status: string;
  email: string | null;
  email_status: "pending" | "valid" | "invalid";
  email_verification_reason: string;
  email_verified_at: string | null;
}

function inferRegion(country: string): RegionPriority {
  const europe = ["united kingdom","ireland","france","germany","spain","italy","netherlands","portugal","belgium","sweden","norway","denmark","finland","poland","ukraine"];
  if (["united states","usa","canada","mexico"].includes(country.toLowerCase())) return "North America";
  if (europe.includes(country.toLowerCase())) return "Europe";
  return "Other English-Speaking";
}

function inferSegment(niche: string): LeadSegment {
  const value = niche.toLowerCase();
  if (/agri|climate|insurance|insurtech/.test(value)) return "AgriTech/Climate";
  if (/webgis|gis|saas|software|startup/.test(value)) return "WebGIS/SaaS";
  if (/engineer|survey|environment|eia|consult/.test(value)) return "Engineering/EIA";
  return "Real Estate/PropTech";
}

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const contentType = request.headers.get("content-type") ?? "";
  let data: Record<string, unknown>;
  if (contentType.includes("application/json")) {
    data = await request.json();
  } else {
    data = Object.fromEntries(await request.formData());
  }

  const niche = String(data.niche ?? "GIS and spatial services");
  const region = String(data.region ?? "Other English-Speaking");
  const cityOrKeywords = String(data.cityKeywords ?? data.city ?? "");
  const importText = String(data.importText ?? "").trim();
  const mode = String(data.mode ?? "search");
  const candidates: Array<Record<string, unknown>> = [];

  if (mode === "import" && importText) {
    const parsed = contentType.includes("application/json")
      ? (JSON.parse(importText) as unknown[])
      : Papa.parse<Record<string, string>>(importText, { header: true, skipEmptyLines: true }).data;
    for (const item of parsed) {
      const record = item as unknown as Record<string, string>;
      candidates.push({
        companyName: record.company_name ?? record.companyName ?? record.name,
        website: record.website ?? record.url,
        country: record.country,
        city: record.city,
        latitude: Number(record.latitude),
        longitude: Number(record.longitude),
        email: record.email,
      });
    }
  } else {
    const key = process.env.GOOGLE_PLACES_API_KEY;
    if (!key) return NextResponse.json({ error: "GOOGLE_PLACES_API_KEY is missing." }, { status: 503 });
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName,places.websiteUri,places.formattedAddress,places.location,places.types" },
      body: JSON.stringify({ textQuery: `${niche} private firms ${cityOrKeywords}`, maxResultCount: 20 }),
    });
    if (!response.ok) return NextResponse.json({ error: "Google Places search failed.", status: await response.text() }, { status: 502 });
    const result = await response.json() as { places?: GooglePlace[] };
    for (const place of result.places ?? []) {
      candidates.push({
        companyName: place.displayName?.text,
        website: place.websiteUri,
        country: region === "North America" ? "United States or Canada" : region,
        city: place.formattedAddress?.split(",")[0],
        latitude: place.location?.latitude,
        longitude: place.location?.longitude,
      });
    }
  }

  const rows = [];
  for (const item of candidates) {
    const companyName = String(item.companyName ?? "").trim();
    const rawWebsite = String(item.website ?? "").trim();
    if (!companyName || !rawWebsite) continue;
    if (!isPrivateFirm(rawWebsite, companyName)) continue;
    const domain = normalizeDomain(rawWebsite);
    const country = String(item.country ?? "").trim() || "English-Speaking Region";
    rows.push({
      company_name: companyName,
      website: `https://${domain}`,
      country,
      region_priority: inferRegion(country) === "North America" && region !== "North America" ? region : inferRegion(country),
      city: String(item.city ?? cityOrKeywords).trim() || null,
      latitude: Number.isFinite(Number(item.latitude)) ? Number(item.latitude) : null,
      longitude: Number.isFinite(Number(item.longitude)) ? Number(item.longitude) : null,
      segment: inferSegment(niche),
      decision_maker_name: null,
      decision_maker_title: null,
      email: String(item.email ?? "").trim() || null,
      status: "New",
    });
  }

  if (!rows.length) return NextResponse.json({ inserted: 0, rejected: candidates.length, leads: [] });
  const uniqueRows = rows.filter((row, index, all) => all.findIndex((other) => normalizeDomain(other.website) === normalizeDomain(row.website)) === index);
  const { data: existing } = await supabase.from("leads").select("id,website").in("website", uniqueRows.map((row) => row.website));
  const existingRows = existing ?? [];
  const existingDomains = new Set((existing ?? []).map((row) => normalizeDomain(row.website)));
  const newRows: ImportedLeadRow[] = [];
  for (const row of uniqueRows.filter((item) => !existingDomains.has(normalizeDomain(item.website)))) {
    if (!row.email) {
      newRows.push({ ...row, region_priority: row.region_priority as RegionPriority, email_status: "pending", email_verification_reason: "email_not_found", email_verified_at: null });
      continue;
    }
    const verification = await verifyEmailBasic(row.email);
    newRows.push({
      ...row,
      region_priority: row.region_priority as RegionPriority,
      email_status: verification.status,
      email_verification_reason: verification.reason,
      email_verified_at: new Date().toISOString(),
      status: verification.status === "invalid" ? "Invalid Email" : row.status,
    });
  }
  let savedRows: Array<{ id: string; website: string }> = [];
  if (newRows.length) {
    const { data, error } = await supabase
      .from("leads")
      .upsert(newRows, { onConflict: "website", ignoreDuplicates: true })
      .select("id,website");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    savedRows = data ?? [];
  }
  return NextResponse.json({
    inserted: newRows.length,
    rejected: candidates.length - newRows.length,
    leads: [...savedRows, ...existingRows].map((saved) => {
      const normalized = newRows.find((row) => normalizeDomain(row.website) === normalizeDomain(saved.website));
      return { id: saved.id, ...(normalized ?? {}), website: saved.website };
    }),
  });
}
