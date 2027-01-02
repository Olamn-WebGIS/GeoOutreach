import * as cheerio from "cheerio";

export interface WebsiteEvidence {
  text: string;
  emails: string[];
  decisionMakerNames: string[];
  projects: string[];
  scraped: boolean;
  pageTitles: string[];
  headings: string[];
  metadata: string[];
}

export function isLikelyPublicEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(normalized)) return false;
  const [local, domain] = normalized.split("@");
  if (!local || !domain) return false;
  if (domain.includes(".css") || domain.includes(".jpg") || domain.includes(".png") || domain.includes(".webp")) return false;
  if (/\.(?:jpg|jpeg|png|gif|webp|css|js|svg)$/i.test(local)) return false;
  return true;
}

export async function fetchWebsiteEvidence(website: string): Promise<WebsiteEvidence> {
  let origin: string;
  try {
    origin = new URL(website).origin;
  } catch {
    return {
      text: "",
      emails: [],
      decisionMakerNames: [],
      projects: [],
      scraped: false,
      pageTitles: [],
      headings: [],
      metadata: [],
    };
  }
  const paths = new Set([
    "",
    "/about",
    "/about-us",
    "/company",
    "/team",
    "/people",
    "/staff",
    "/leadership",
    "/contact",
    "/contact-us",
    "/get-in-touch",
    "/projects",
    "/portfolio",
  ]);
  const chunks: string[] = [];
  const emails = new Set<string>();
  const projects = new Set<string>();
  const titles = new Set<string>();
  const headings = new Set<string>();
  const metadata = new Set<string>();
  let checked = 0;

  for (const path of paths) {
    if (checked >= 24) break;
    checked++;
    try {
      const response = await fetch(`${origin}${path}`, {
        headers: { "User-Agent": "GeoOutreach/1.0 (+internal GIS lead audit)" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const html = await response.text();
      const $ = cheerio.load(html);
      const pageTitle = $("title").first().text().replace(/\s+/g, " ").trim();
      if (pageTitle) titles.add(pageTitle);
      const description = $('meta[name="description"]').attr("content")?.trim();
      if (description) chunks.push(`Meta description: ${description}`);
      if (description) metadata.add(description);
      const ogTitle = $('meta[property="og:title"]').attr("content")?.trim();
      const ogDescription = $('meta[property="og:description"]').attr("content")?.trim();
      if (ogTitle) metadata.add(`OG title: ${ogTitle}`);
      if (ogDescription) metadata.add(`OG description: ${ogDescription}`);
      $("a[href]").each((_, el) => {
        const href = $(el).attr("href")?.trim();
        if (!href) return;
        let absolute: URL;
        try {
          absolute = new URL(href, `${origin}${path}`);
        } catch {
          return;
        }
        if (absolute.origin !== origin) return;
        const linkText = $(el).text().toLowerCase();
        const hrefLower = absolute.pathname.toLowerCase();
        if (
          /about|company|team|people|staff|leadership|contact|touch|project|portfolio/.test(linkText)
          || /\/(?:about|company|team|people|staff|leadership|contact|touch|project|portfolio)(?:\/|$)/.test(hrefLower)
        ) {
          paths.add(absolute.pathname);
        }
      });
      $("script,style,noscript,svg").remove();
      const text = $("body").text().replace(/\s+/g, " ").trim();
      if (text) chunks.push(text.slice(0, 5000));
      for (const match of html.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) {
        const candidate = match[0].toLowerCase();
        if (isLikelyPublicEmail(candidate)) emails.add(candidate);
      }
      $("h1,h2,h3").each((_, el) => {
        const heading = $(el).text().replace(/\s+/g, " ").trim();
        if (heading.length > 4 && heading.length < 100) projects.add(heading);
        if (heading.length > 4 && heading.length < 100) headings.add(heading);
      });
    } catch {
      // Continue with any reachable page.
    }
  }

  const text = chunks.join(" ").slice(0, 12000);
  const nameMatches = text.match(/\b(?:Dr\.?|Mr\.?|Ms\.?|Mrs\.)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}/g) ?? [];
  return {
    text,
    emails: [...emails].slice(0, 8),
    decisionMakerNames: [...new Set(nameMatches)].slice(0, 5),
    projects: [...projects].slice(0, 8),
    scraped: text.length > 0,
    pageTitles: [...titles].slice(0, 12),
    headings: [...headings].slice(0, 30),
    metadata: [...metadata].slice(0, 20),
  };
}

export interface SpatialAudit {
  verified: boolean;
  summary: string;
}

export async function runOverpassAudit(latitude: number, longitude: number): Promise<SpatialAudit> {
  const query = `[out:json][timeout:25];(nwr(around:1000,${latitude},${longitude})["waterway"];nwr(around:1000,${latitude},${longitude})["natural"="water"];nwr(around:1000,${latitude},${longitude})["natural"="coastline"];nwr(around:1000,${latitude},${longitude})["highway"];nwr(around:1000,${latitude},${longitude})["building"];nwr(around:1000,${latitude},${longitude})["landuse"];nwr(around:1000,${latitude},${longitude})["amenity"];nwr(around:1000,${latitude},${longitude})["railway"];);out tags center;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
  ];
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json",
          "User-Agent": process.env.OSM_USER_AGENT || "GeoOutreach/1.0 (contact@yourdomain.com)",
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) continue;
      const data = await response.json() as { elements?: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> };
      const elements = data.elements ?? [];
      if (!elements.length) return { verified: false, summary: "" };

      const toRadians = (value: number) => value * Math.PI / 180;
      const haversineMeters = (lat: number, lon: number) => {
        const earthRadius = 6371000;
        const dLat = toRadians(lat - latitude);
        const dLon = toRadians(lon - longitude);
        const a = Math.sin(dLat / 2) ** 2
          + Math.cos(toRadians(latitude)) * Math.cos(toRadians(lat)) * Math.sin(dLon / 2) ** 2;
        return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      };
      const positionOf = (element: (typeof elements)[number]) => ({
        lat: element.lat ?? element.center?.lat,
        lon: element.lon ?? element.center?.lon,
      });
      const nearest = (predicate: (tags: Record<string, string>) => boolean) => {
        const matches = elements
          .filter((element) => predicate(element.tags ?? {}))
          .map((element) => {
            const position = positionOf(element);
            return position.lat != null && position.lon != null
              ? { element, distance: haversineMeters(position.lat, position.lon) }
              : null;
          })
          .filter((item): item is { element: (typeof elements)[number]; distance: number } => Boolean(item));
        matches.sort((a, b) => a.distance - b.distance);
        return matches[0] ?? null;
      };

      const water = nearest((tags) => Boolean(tags.waterway || tags.natural === "water" || tags.natural === "coastline"));
      const roads = elements.filter((element) => Boolean(element.tags?.highway));
      const buildings = elements.filter((element) => Boolean(element.tags?.building));
      const landUse = elements.find((element) => element.tags?.landuse)?.tags?.landuse;
      const railway = nearest((tags) => Boolean(tags.railway));
      const roadNearest = nearest((tags) => Boolean(tags.highway));

      const observations: string[] = [];
      if (water) {
        const distance = Math.round(water.distance);
        const waterType = water.element.tags?.waterway || water.element.tags?.natural || "mapped water feature";
        observations.push(`approximately ${distance} m from mapped ${waterType}`);
      }
      if (roadNearest) {
        observations.push(`nearest mapped road about ${Math.round(roadNearest.distance)} m away`);
      }
      if (roads.length) observations.push(`${roads.length} mapped road segment${roads.length === 1 ? "" : "s"} within 1 km`);
      if (buildings.length) observations.push(`${buildings.length} mapped building${buildings.length === 1 ? "" : "s"} within 1 km`);
      if (railway) observations.push(`rail infrastructure about ${Math.round(railway.distance)} m away`);
      if (landUse) observations.push(`nearby mapped land use: ${landUse.replaceAll("_", " ")}`);

      if (!observations.length) return { verified: false, summary: "" };
      const summary = `Spatial context within roughly 1 km: ${observations.join("; ")}.`;
      return { verified: true, summary };
    } catch {
      continue;
    }
  }
  return { verified: false, summary: "" };
}
