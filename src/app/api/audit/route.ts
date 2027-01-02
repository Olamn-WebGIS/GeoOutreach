import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { fetchWebsiteEvidence, isLikelyPublicEmail, runOverpassAudit } from "@/lib/audit";
import { containsOutreachPlaceholder, outreachPlaybook } from "@/config/outreach-playbook";
import { verifyEmail } from "@/lib/verifyEmail";

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { leadId } = await request.json();
  if (!leadId) return NextResponse.json({ error: "leadId is required." }, { status: 400 });

  const { data: lead, error } = await supabase.from("leads").select("*").eq("id", leadId).single();
  if (error || !lead) return NextResponse.json({ error: "Lead not found." }, { status: 404 });

  let latitude = lead.latitude == null ? null : Number(lead.latitude);
  let longitude = lead.longitude == null ? null : Number(lead.longitude);
  let city = lead.city;
  if (!city && latitude != null && longitude != null) {
    try {
      const reverseUrl = new URL("https://nominatim.openstreetmap.org/reverse");
      reverseUrl.searchParams.set("format", "jsonv2");
      reverseUrl.searchParams.set("lat", String(latitude));
      reverseUrl.searchParams.set("lon", String(longitude));
      reverseUrl.searchParams.set("addressdetails", "1");
      const reverseResponse = await fetch(reverseUrl, {
        headers: { "User-Agent": process.env.OSM_USER_AGENT || "GeoOutreach/1.0 (contact@yourdomain.com)", "Accept-Language": "en" },
        signal: AbortSignal.timeout(15000),
      });
      if (reverseResponse.ok) {
        const reverse = await reverseResponse.json() as { address?: Record<string, string> };
        city = reverse.address?.city || reverse.address?.town || reverse.address?.village || reverse.address?.county || null;
      }
    } catch {
      city = lead.city;
    }
  }
  if (latitude == null || longitude == null) {
    const cityQuery = [city, lead.country].filter(Boolean).join(", ");
    if (cityQuery) {
      try {
        const geocodeUrl = new URL("https://nominatim.openstreetmap.org/search");
        geocodeUrl.searchParams.set("format", "json");
        geocodeUrl.searchParams.set("limit", "1");
        geocodeUrl.searchParams.set("addressdetails", "1");
        geocodeUrl.searchParams.set("q", cityQuery);
        const geocodeResponse = await fetch(geocodeUrl, {
          headers: { "User-Agent": process.env.OSM_USER_AGENT || "GeoOutreach/1.0 (contact@yourdomain.com)", "Accept-Language": "en" },
          signal: AbortSignal.timeout(15000),
        });
        if (geocodeResponse.ok) {
          const results = await geocodeResponse.json() as Array<{ lat: string; lon: string }>;
          if (results[0]) {
            latitude = Number(results[0].lat);
            longitude = Number(results[0].lon);
          }
        }
      } catch {
        // Leave coordinates unset; the fallback outreach remains neutral.
      }
    }
  }
  if (city !== lead.city || latitude !== lead.latitude || longitude !== lead.longitude) {
    await supabase.from("leads").update({ city, latitude, longitude }).eq("id", leadId);
  }

  const evidence = await fetchWebsiteEvidence(lead.website);
  const spatial = latitude != null && longitude != null
    ? await runOverpassAudit(latitude, longitude)
    : { verified: false, summary: "" };
  const spatialSummary = spatial.verified ? spatial.summary : "";

  const { data: settingsRows } = await supabase.from("settings").select("*").eq("id", 1).limit(1);
  const settings = settingsRows?.[0];
  const portfolioUrl = settings?.portfolio_url?.trim()
    || process.env.PORTFOLIO_URL?.trim()
    || outreachPlaybook.portfolioUrl;
  const normalizedPortfolioUrl = portfolioUrl.replace(/[.,;:!?]+$/, "").trim();
  const safePortfolioUrl = /^(https?:\/\/)?(?!.*(?:your-|todo|\[))[^\s]+/i.test(normalizedPortfolioUrl) && normalizedPortfolioUrl
    && !/example\.com|yourdomain|your-portfolio/i.test(portfolioUrl)
    ? normalizedPortfolioUrl
    : "";
  const apiKey = process.env.GEMINI_API_KEY;
  console.log("GeoOutreach audit:", {
    geminiKeyPresent: Boolean(apiKey),
    websiteScrapingSucceeded: evidence.scraped,
  });
  let ai: Record<string, string> = {
    trigger_signal: evidence.projects[0] ?? "Public project and business signals indicate a potential GIS workflow need.",
    spatial_bottleneck: "Location, infrastructure, or project data may be fragmented across tools and teams.",
    email_subject: `${lead.company_name} + spatial workflows`,
  };

  if (apiKey) {
    const prompt = `Write concise JSON for a cold Remote Sensing, GIS and WebGIS outreach lead.
OUTREACH PLAYBOOK
Sender bio: ${outreachPlaybook.senderBio}
Portfolio: ${outreachPlaybook.portfolioUrl}
Tone rules: ${outreachPlaybook.toneRules.join(" ")}
Banned phrases/placeholders: ${outreachPlaybook.bannedPhrases.join(", ")}
Niche pain point: ${outreachPlaybook.perNichePainPoints[lead.segment] || "Fragmented location and project data."}
Remote sensing / GIS value angle: ${outreachPlaybook.remoteSensingAngles[lead.segment] || "Use verified imagery, spatial, or project context only when supported."}
Few-shot example subject: ${outreachPlaybook.fewShotExamples[0].subject}
Few-shot example body: ${outreachPlaybook.fewShotExamples[0].body}

Company: ${lead.company_name}
Niche: ${lead.segment}
Decision maker: ${lead.decision_maker_name || evidence.decisionMakerNames[0] || "the relevant director"}
Website evidence (scraped from homepage and internal About, Team, Contact, Projects, and Services pages):
${evidence.text.slice(0, 20000)}
Page titles: ${evidence.pageTitles.join(" | ") || "Not identified"}
Website metadata: ${evidence.metadata.join(" | ") || "Not identified"}
Website sections/headings: ${evidence.headings.join(" | ") || "Not identified"}
Projects or active services: ${evidence.projects.join("; ") || "Not identified"}
Public emails: ${evidence.emails.join(", ") || "None found"}
Spatial audit verified: ${spatial.verified ? "yes" : "no"}
Spatial audit context: ${spatialSummary || "Neutral: no verified nearby spatial context"}
Portfolio URL: ${safePortfolioUrl || "No portfolio URL configured"}

STRICT GROUNDING:
- Start with the company name or its real work. Do not open with generic phrases such as "Hope you are well", "Nice to meet you", or "I hope this finds you well".
- Infer the company's core business from title tags, metadata, page headings, services, and projects. Use a precise first sentence that proves you understood what the company does.
- State one credible way Remote Sensing or GIS could improve that business: be specific to its operations, assets, projects, sites, routes, land, infrastructure, environmental evidence, reporting, or customer experience.
- End the middle of the email with a low-pressure opportunity to discuss a specific use case; do not ask for a generic meeting.
- Read the scraped website evidence deeply. Explain what this specific company appears to do, name its services/projects/market where supported, and tailor the bottleneck to that work.
- Propose one realistic Remote Sensing, GIS, spatial-data, or WebGIS improvement tied to the company's work: for example site monitoring, spatial project reporting, route/asset mapping, land-cover/change detection, drainage or DEM analysis, portfolio/location insights, or survey-data integration.
- Do not repeat the same generic sentence across leads. Use the company name naturally and reference lead-specific evidence or spatial context.
- The decision maker is Mr Hanratty only if this website evidence or lead record clearly identifies that name; otherwise use a neutral greeting.
- Write natural British English and correctly handle company possessives. For example, write "PFK Estate Agents’" for a company name ending in s, not "PFK Estate Agents'".
- Use the scraped public website evidence and the company name. Do not write a generic paragraph that ignores the firm's actual work.
- If a verified ~1 km water/drainage finding is provided, naturally mention the nearby mapped water/drainage context as a possible location-data workflow opportunity. Do not paste the audit sentence verbatim.
- Cite verified spatial facts only when Spatial audit verified is yes.
- If no audit is verified, use a neutral workflow hook and do not mention imagery, drainage, roads, elevation, LULC, or change detection as fact.
- Never include OSM failure text, placeholders, TODO, brackets, or an invented portfolio URL.

Return valid JSON with keys trigger_signal, spatial_bottleneck, email_subject, email_body.
A complete natural email body should be 60-85 words.
The subject must be under 50 characters.
Strictly include the portfolio URL.
Do not place any punctuation immediately after the portfolio URL.
End exactly with:
Adeoye Favour Olamilekan — Remote Sensing & Geospatial Scientist`;
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json" } }),
      });
      if (response.ok) {
        const result = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        const text = result.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
        ai = { ...ai, ...JSON.parse(text.replace(/^```json\s*/i, "").replace(/```$/, "")) };
      } else {
        const responseText = await response.text();
        console.error("GeoOutreach Gemini request failed:", {
          status: response.status,
          responseBody: responseText.slice(0, 1000),
        });
        return NextResponse.json({
          error: `Gemini request failed (${response.status}): ${responseText.slice(0, 1000)}`,
          geminiKeyPresent: true,
          websiteScrapingSucceeded: evidence.scraped,
          geminiError: true,
        }, { status: 502 });
      }
    } catch (geminiError) {
      const message = geminiError instanceof Error ? geminiError.message : "Unknown Gemini/JSON generation error";
      console.error("GeoOutreach Gemini generation error:", message);
      return NextResponse.json({
        error: `Gemini generation failed: ${message}`,
        geminiKeyPresent: true,
        websiteScrapingSucceeded: evidence.scraped,
        geminiError: true,
      }, { status: 502 });
    }
  }

  const outreachHook = spatial.verified
    ? `${spatialSummary} This may indicate a bottleneck in keeping location, infrastructure, and project data connected across teams.`
    : "Your public project and location information may indicate opportunities to improve how project, infrastructure, and location data are managed across teams.";
  const portfolioLine = safePortfolioUrl
    ? `Here are examples of my work: ${safePortfolioUrl}`
    : "I would be happy to share relevant examples of my Remote Sensing, GIS, and WebGIS work.";
  const fallbackBody = `${lead.company_name} appears to be working on location-dependent projects and public spatial data. ${outreachHook}\n\nI use Remote Sensing, GIS and WebGIS workflows to turn that location and project context into practical decision tools. ${portfolioLine}\n\nWould it be useful to discuss one specific spatial workflow for ${lead.company_name}?\n\nAdeoye Favour Olamilekan — Remote Sensing & Geospatial Scientist`;
  const draftBody = ai.email_body || fallbackBody;
  const draftSubject = String(ai.email_subject ?? "").slice(0, 49);
  const hasPlaceholder = containsOutreachPlaceholder(`${draftSubject}\n${draftBody}`);
  const cleanBody = hasPlaceholder ? fallbackBody : draftBody;
  const cleanSubject = containsOutreachPlaceholder(draftSubject) ? `${lead.company_name} + spatial workflows` : draftSubject;
  const recipientEmail = lead.email && isLikelyPublicEmail(lead.email)
    ? lead.email
    : evidence.emails.find(isLikelyPublicEmail) || null;
  let emailVerification = {
    status: (lead.email_status || "pending") as "pending" | "valid" | "invalid" | "catch_all" | "unknown",
    reason: lead.email_verification_reason || "",
  };
  if (recipientEmail && !lead.email_verified_at) {
    emailVerification = await verifyEmail(recipientEmail);
  }
  const update = {
    trigger_signal: ai.trigger_signal,
    spatial_bottleneck: ai.spatial_bottleneck,
    gis_audit_summary: spatialSummary,
    matched_proof_asset: safePortfolioUrl,
    email_subject: cleanSubject,
    email_body: cleanBody,
    decision_maker_name: lead.decision_maker_name || evidence.decisionMakerNames[0] || null,
    email: recipientEmail,
    email_status: emailVerification.status,
    email_verification_reason: emailVerification.reason,
    email_verified_at: recipientEmail && !lead.email_verified_at ? new Date().toISOString() : lead.email_verified_at,
    status: !recipientEmail
      ? "Needs Enrichment"
      : emailVerification.status === "invalid"
        ? "Invalid Email"
        : "Pending Review",
  };
  const { error: updateError } = await supabase.from("leads").update(update).eq("id", leadId);
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
  return NextResponse.json({
    ...lead,
    ...update,
    audit_verified: spatial.verified,
  });
}
