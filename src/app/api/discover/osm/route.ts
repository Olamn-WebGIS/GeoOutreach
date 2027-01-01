import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isPrivateFirm, normalizeDomain } from "@/lib/private-firm";
import { LeadSegment, RegionPriority } from "@/types/lead";
import { verifyEmailBasic } from "@/lib/verifyEmail";

interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  address?: Record<string, string>;
  boundingbox?: [string, string, string, string];
}

interface OsmElement {
  id: number;
  type: "node" | "way" | "relation";
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface VerifiedCandidate {
  company_name: string;
  website: string;
  phone: string | null;
  email: string | null;
  country: string;
  city: string;
  latitude: number;
  longitude: number;
  region_priority: RegionPriority;
  segment: LeadSegment;
  status: string;
  email_status: "pending" | "valid" | "invalid";
  email_verification_reason: string;
  email_verified_at: string | null;
};

const geocodeCache = new Map<string, NominatimResult | null>();
let lastNominatimRequest = 0;

function inferRegion(country: string, requestedRegion: string): RegionPriority {
  const europe = ["united kingdom","ireland","france","germany","spain","italy","netherlands","portugal","belgium","sweden","norway","denmark","finland","poland","ukraine"];
  const lower = country.toLowerCase();
  if (["united states","usa","canada","mexico"].includes(lower)) return "North America";
  if (europe.includes(lower)) return "Europe";
  if (requestedRegion === "North America" || requestedRegion === "Europe") return requestedRegion;
  return "Other English-Speaking";
}

function inferSegment(niche: string): LeadSegment {
  const value = niche.toLowerCase();
  if (/photogram|remote sensing|drone|orthomosaic|lidar/.test(value)) return "Remote Sensing/Photogrammetry";
  if (/environmental|agritech|agri-tech|agriculture|agribusiness/.test(value)) return "Environmental/Agritech";
  if (/agri|climate|insurance|insurtech/.test(value)) return "AgriTech/Climate";
  if (/webgis|gis|saas|software|startup/.test(value)) return "WebGIS/SaaS";
  if (/engineer|survey|environment|eia|consult/.test(value)) return "Engineering/EIA";
  return "Real Estate/PropTech";
}

function nicheFilters(niche: string): string[] {
  const value = niche.toLowerCase();
  if (/all niches/.test(value)) {
    return [
      "office=estate_agent","office=property_management","office=architect","office=engineering",
      "office=surveyor","office=research","office=geomatics","office=company","office=it",
      "office=software","landuse=farmland","office=consulting","office=environmental",
    ];
  }
  if (/remote sensing|photogram|drone|orthomosaic|lidar/.test(value)) {
    return ["office=surveyor", "office=research", "office=geomatics", "office=engineering", "office=company"];
  }
  if (/environmental|agritech|agri-tech|agriculture/.test(value)) {
    return ["office=research", "office=consulting", "office=environmental", "landuse=farmland"];
  }
  if (/estate|proptech|property|real estate/.test(value)) {
    return ["office=estate_agent", "office=property_management", "real_estate_agent=yes"];
  }
  if (/webgis|gis|saas|software|startup/.test(value)) {
    return ["office=company", "office=it", "office=software"];
  }
  if (/civil|engineer|architect|survey/.test(value)) {
    return ["office=architect", "office=engineering", "office=surveyor"];
  }
  if (/environment|eia|consult/.test(value)) {
    return ["office=consulting", "office=environmental"];
  }
  return ["office=company", "office=consulting", "office=estate_agent"];
}

function websiteFor(tags: Record<string, string>): string | null {
  const raw = tags.website || tags["contact:website"] || tags.url;
  if (!raw) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withProtocol).toString();
  } catch {
    return null;
  }
}

async function geocode(query: string): Promise<NominatimResult | null> {
  const cacheKey = query.toLowerCase();
  if (geocodeCache.has(cacheKey)) return geocodeCache.get(cacheKey) ?? null;

  const wait = Math.max(0, 1100 - (Date.now() - lastNominatimRequest));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastNominatimRequest = Date.now();

  const userAgent = process.env.OSM_USER_AGENT || "GeoOutreach/1.0 (contact@yourdomain.com)";
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("q", query);

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": userAgent, "Accept-Language": "en" },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Nominatim returned ${response.status}`);
    const results = await response.json() as NominatimResult[];
    const result = results[0] ?? null;
    geocodeCache.set(cacheKey, result);
    return result;
  } catch {
    geocodeCache.set(cacheKey, null);
    return null;
  }
}

async function queryOverpass(query: string): Promise<{ elements: OsmElement[]; status?: number }> {
  const primary = "https://overpass-api.de/api/interpreter";
  const fallback = process.env.OVERPASS_URL?.trim();
  const endpoints = [...new Set([
    primary,
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    ...(fallback ? [fallback] : []),
  ])];

  for (const endpoint of endpoints) {
    try {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json",
          "User-Agent": process.env.OSM_USER_AGENT || "GeoOutreach/1.0 (contact@yourdomain.com)",
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        if (response.status === 429 || response.status === 504) continue;
        continue;
      }
      const data = await response.json() as { elements?: OsmElement[] };
      return { elements: data.elements ?? [] };
    } catch (error) {
      if (error instanceof Error && /429|504/.test(error.message)) continue;
    }
  }
  return { elements: [], status: 503 };
}

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const body = await request.json() as { niche?: string; region?: string; cityOrKeywords?: string };
  const niche = body.niche?.trim() || "company";
  const region = body.region?.trim() || "Other English-Speaking";
  const cityOrKeywords = body.cityOrKeywords?.trim();
  if (!cityOrKeywords) {
    return NextResponse.json({
      error: "Enter a city or keywords before discovery.",
    }, { status: 400 });
  }
  const location = cityOrKeywords;
  const geocoded = await geocode(location);
  if (!geocoded) {
    return NextResponse.json({
      error: "Could not geocode that city or region. Try a more specific city or country.",
    }, { status: 404 });
  }

  const lat = Number(geocoded.lat);
  const lon = Number(geocoded.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return NextResponse.json({ error: "Geocoding returned invalid coordinates." }, { status: 502 });
  }

  const filters = nicheFilters(niche);
  const countryBoundingBox = geocoded.boundingbox
    ?.map((value) => Number(value))
    .every((value) => Number.isFinite(value))
    ? geocoded.boundingbox
    : null;
  const overpassFilters = filters.map((filter) => {
    const [key, value] = filter.split("=");
    if (countryBoundingBox) {
      const [south, north, west, east] = [
        Number(countryBoundingBox[0]),
        Number(countryBoundingBox[1]),
        Number(countryBoundingBox[2]),
        Number(countryBoundingBox[3]),
      ];
      return value
        ? `nwr(${south},${west},${north},${east})["${key}"="${value}"];`
        : `nwr(${south},${west},${north},${east})["${key}"];`;
    }
    return value
      ? `nwr(around:50000,${lat},${lon})["${key}"="${value}"];`
      : `nwr(around:50000,${lat},${lon})["${key}"];`;
  }).join("");
  const query = `[out:json][timeout:25];${overpassFilters}out center tags 100;`;
  const overpass = await queryOverpass(query);
  if (overpass.status === 503) {
    return NextResponse.json({
      error: "OpenStreetMap is temporarily busy or unavailable (429/504/network). Please retry shortly.",
    }, { status: 503 });
  }

  const candidates = overpass.elements
    .map((element) => {
      const tags = element.tags ?? {};
      const governmentOrNgo = tags.government || tags.office === "government" || tags.office === "ngo"
        || /government|municipal|municipality|county council|ministry|university|public utility|council/i.test(
          `${tags.name ?? ""} ${tags.operator ?? ""}`,
        );
      if (governmentOrNgo) return null;
      const name = tags.name?.trim();
      const website = websiteFor(tags);
      if (!name) return null;
      if (website && !isPrivateFirm(website, name)) return null;
      if (!website) return null;
      const elementLat = element.lat ?? element.center?.lat ?? lat;
      const elementLon = element.lon ?? element.center?.lon ?? lon;
      const address = tags["addr:city"] || tags["addr:town"] || tags["addr:village"]
        || tags["addr:district"] || tags["addr:suburb"]
        || geocoded.address?.city || geocoded.address?.town || geocoded.address?.village
        || geocoded.address?.municipality || geocoded.address?.county || "";
      const displayNameCountry = geocoded.display_name?.split(",").map((part) => part.trim()).filter(Boolean).at(-1);
      const country = tags["addr:country"] || geocoded.address?.country || displayNameCountry || region;
      return {
        company_name: name,
        website: new URL(website).toString().replace(/\/$/, ""),
        phone: tags.phone || tags["contact:phone"] || null,
        email: tags.email || tags["contact:email"] || null,
        country,
        city: address,
        latitude: elementLat,
        longitude: elementLon,
        region_priority: inferRegion(country, region),
        segment: inferSegment(niche),
        status: "New",
      };
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row));

  const unique = candidates.filter((row, index, all) =>
    all.findIndex((other) => normalizeDomain(other.website) === normalizeDomain(row.website)) === index,
  );
  if (!unique.length) return NextResponse.json({ inserted: 0, rejected: 0, leads: [] });

  const { data: existing } = await supabase
    .from("leads")
    .select("id,website")
    .in("website", unique.map((row) => row.website));
  const existingRows = existing ?? [];
  const existingDomains = new Set((existing ?? []).map((row) => normalizeDomain(row.website)));
  const verifiedUnique: VerifiedCandidate[] = [];
  for (const row of unique) {
    if (!row.email) {
      verifiedUnique.push({ ...row, email_status: "pending", email_verification_reason: "email_not_found", email_verified_at: null });
      continue;
    }
    const verification = await verifyEmailBasic(row.email);
    verifiedUnique.push({
      ...row,
      email_status: verification.status,
      email_verification_reason: verification.reason,
      email_verified_at: new Date().toISOString(),
      status: verification.status === "invalid" ? "Invalid Email" : row.status,
    });
  }
  const newRows = verifiedUnique
    .filter((row) => !existingDomains.has(normalizeDomain(row.website)))
    .map((row) => ({
      company_name: row.company_name,
      website: row.website,
      country: row.country,
      city: row.city,
      latitude: row.latitude,
      longitude: row.longitude,
      region_priority: row.region_priority,
      segment: row.segment,
      status: row.status,
      email: row.email,
      email_status: row.email_status,
      email_verification_reason: row.email_verification_reason,
      email_verified_at: row.email_verified_at,
    }));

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
    rejected: unique.length - newRows.length,
    leads: [...savedRows, ...existingRows].map((saved) => {
      const normalized = unique.find((item) => normalizeDomain(item.website) === normalizeDomain(saved.website));
      return {
        id: saved.id,
        ...(normalized ?? {}),
        website: saved.website,
      };
    }),
  });
}
