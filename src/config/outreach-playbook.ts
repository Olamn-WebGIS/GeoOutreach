export const outreachPlaybook = {
  senderBio:
    "Adeoye Favour Olamilekan is a Remote Sensing & Geospatial Scientist who uses GIS and WebGIS to help firms turn satellite imagery, spatial datasets, field context, and project information into practical decision tools.",
  portfolioUrl: "https://favour-portfolio-psi.vercel.app/",
  toneRules: [
    "Keep the email concise, professional, and specific.",
    "Open with the company's actual work or a specific project/service you can infer from its metadata and website.",
    "Propose a specific business use case for Remote Sensing, GIS, or WebGIS.",
    "Use a calm consultative tone; never use hype or pressure.",
    "Reference only evidence visible in public company context.",
    "Do not claim that a spatial bottleneck is verified unless the audit summary supports it.",
  ],
  bannedPhrases: [
    "I hope this email finds you well",
    "guaranteed",
    "leads the industry",
    "revolutionary",
    "your-",
    "TODO",
    "[name]",
    "[company]",
    "[portfolio]",
    "Nearby spatial context could not be verified",
  ],
  perNichePainPoints: {
    "Real Estate/PropTech":
      "Fragmented site, parcel, property, portfolio, and market-location data across spreadsheets and disconnected platforms.",
    "Engineering/EIA":
      "Slow coordination of infrastructure layers, field evidence, environmental constraints, and project documentation.",
    "WebGIS/SaaS":
      "Difficulty translating spatial datasets into clear, scalable customer workflows and decision interfaces.",
    "AgriTech/Climate":
      "Complex field, weather, land, crop, and climate-risk datasets that are difficult to operationalize.",
    "Remote Sensing/Photogrammetry":
      "Raw imagery, orthomosaics, elevation products, and change-detection results need repeatable interpretation and accessible delivery.",
    "Environmental/Agritech":
      "Environmental and agricultural teams need land-cover, drainage, field-boundary, and change-monitoring evidence that connects to operational decisions.",
  } as Record<string, string>,
  remoteSensingAngles: {
    "Real Estate/PropTech":
      "Use site imagery and change context for project monitoring, location evidence, and portfolio reporting.",
    "Engineering/EIA":
      "Add DEM/drainage context, mapped infrastructure context, LULC evidence, and repeatable site monitoring.",
    "WebGIS/SaaS":
      "Deliver imagery, change-detection layers, and spatial summaries through a clear WebGIS interface.",
    "AgriTech/Climate":
      "Use seasonal imagery, LULC/change detection, field boundaries, and vegetation or land-condition context.",
    "Remote Sensing/Photogrammetry":
      "Connect orthomosaics, DEMs, photogrammetry outputs, imagery QA, and change detection to a practical workflow.",
    "Environmental/Agritech":
      "Apply LULC mapping, drainage/DEM context, field monitoring, and repeatable change detection to environmental decisions.",
  } as Record<string, string>,
  fewShotExamples: [
    {
      subject: "A cleaner location workflow",
      body:
        "Hi there, I noticed your team appears to work across multiple project locations. GIS workflows can help connect site context, infrastructure layers, and project updates so teams use one reliable view. I help firms build practical WebGIS tools around those workflows. Relevant examples are available at https://favour-portfolio-psi.vercel.app/ Would a short review of your current process be useful?",
    },
    {
      subject: "Site imagery into project decisions",
      body:
        "Hi there, I noticed your team works with changing project locations and environmental conditions. Repeatable imagery, change detection, and mapped site context can help teams compare progress and communicate findings without replacing on-site work. I build practical GIS and WebGIS delivery tools around those inputs. Relevant examples are available at https://favour-portfolio-psi.vercel.app/ Would a short workflow review be useful?",
    },
    {
      subject: "Turning survey data into usable layers",
      body:
        "Hi there, surveying and project teams often have strong field data but limited time to turn it into a consistent spatial view. I help connect survey outputs, elevation context, and project boundaries to a clear GIS or WebGIS workflow. Relevant examples are available at https://favour-portfolio-psi.vercel.app/ Would it help to compare notes on one current project?",
    },
  ],
};

export type GeoNiche =
  | "Real estate developer"
  | "PropTech"
  | "Civil engineering"
  | "WebGIS"
  | "Remote sensing & photogrammetry"
  | "Environmental / agritech";

export const NICHE_OSM_TAGS: Record<GeoNiche, string[]> = {
  "Real estate developer": ["office=estate_agent", "office=property_management"],
  "PropTech": ["office=estate_agent", "office=property_management", "office=company"],
  "Civil engineering": ["office=engineering", "office=architect", "office=surveyor"],
  "WebGIS": ["office=company", "office=it", "office=software"],
  "Remote sensing & photogrammetry": ["office=surveyor", "office=research", "office=geomatics", "office=engineering"],
  "Environmental / agritech": ["office=research", "office=consulting", "office=environmental", "landuse=farmland"],
};

export function containsOutreachPlaceholder(value: string): boolean {
  return [
    /your-/i,
    /yourdomain/i,
    /example\.com/i,
    /example\.[a-z]/i,
    /https?:\/\/your-portfolio/i,
    /\bTODO\b/i,
    /\[[^\]]+\]/,
    /\bplaceholder\b/i,
    /Nearby spatial context could not be verified/i,
    /could not be verified from OpenStreetMap/i,
  ].some((pattern) => pattern.test(value));
}
