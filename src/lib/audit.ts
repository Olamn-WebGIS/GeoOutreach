import * as cheerio from "cheerio";

export interface WebsiteEvidence {
  text: string;
  emails: string[];
  decisionMakerNames: string[];
  projects: string[];
  scraped: boolean;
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
  for (const path of paths) {
    try {
      const response = await fetch(`${origin}${path}`, {
        headers: { "User-Agent": "GeoOutreach/1.0 (+internal GIS lead audit)" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const html = await response.text();
      const $ = cheerio.load(html);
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
  };
}

export interface SpatialAudit {
  verified: boolean;
  summary: string;
}

export async function runOverpassAudit(latitude: number, longitude: number): Promise<SpatialAudit> {
  const query = `[out:json][timeout:20];(way(around:1000,${latitude},${longitude})["waterway"];way(around:1000,${latitude},${longitude})["natural"="water"];way(around:1000,${latitude},${longitude})["highway"];relation(around:1000,${latitude},${longitude})["landuse"="commercial"];);out tags center;`;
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
      const data = await response.json() as { elements?: Array<{ tags?: Record<string, string> }> };
      const elements = data.elements ?? [];
      const tags = elements.flatMap((element) => Object.entries(element.tags ?? {}));
      const hasWater = tags.some(([key, value]) => key === "waterway" || (key === "natural" && value === "water"));
      const roadCount = tags.filter(([key]) => key === "highway").length;
      if (hasWater) return { verified: true, summary: "Located within roughly 1 km of mapped water or drainage infrastructure." };
      if (roadCount >= 8) return { verified: true, summary: "Located in a road-rich urban operating zone with dense mapped infrastructure." };
      if (roadCount > 0) return { verified: true, summary: "Located near mapped road infrastructure, supporting the need for location-aware operations." };
      return { verified: false, summary: "" };
    } catch {
      continue;
    }
  }
  return { verified: false, summary: "" };
}
