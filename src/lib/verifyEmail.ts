import { resolveMx } from "node:dns/promises";

export type EmailVerificationStatus = "pending" | "valid" | "invalid" | "catch_all" | "unknown";

export interface EmailVerificationResult {
  status: EmailVerificationStatus;
  reason: string;
}

function isSyntaxValid(email: string): boolean {
  return /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email.trim());
}

export async function verifyEmailBasic(rawEmail: string): Promise<EmailVerificationResult & { status: "valid" | "invalid" }> {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return { status: "invalid", reason: "missing_email" };
  if (!isSyntaxValid(email)) return { status: "invalid", reason: "invalid_syntax" };

  const [local, domain] = email.split("@");
  if (/^(?:noreply|no-reply|donotreply|do-not-reply)$/i.test(local)) {
    return { status: "invalid", reason: "blocked_prefix" };
  }
  if (domain.includes(".css") || domain.includes(".jpg") || domain.includes(".png") || domain.includes(".webp")) {
    return { status: "invalid", reason: "invalid_domain" };
  }

  try {
    const records = await resolveMx(domain);
    if (!records.length) return { status: "invalid", reason: "no_mx_record" };
    return { status: "valid", reason: "mx_verified" };
  } catch {
    return { status: "invalid", reason: "mx_lookup_failed" };
  }
}

export async function verifyEmail(rawEmail: string): Promise<EmailVerificationResult> {
  const basic = await verifyEmailBasic(rawEmail);
  if (basic.status === "invalid") return basic;

  const zeroBounceKey = process.env.ZEROBOUNCE_API_KEY?.trim();
  if (zeroBounceKey) {
    try {
      const url = new URL("https://api.zerobounce.net/v2/validate");
      url.searchParams.set("api_key", zeroBounceKey);
      url.searchParams.set("email", rawEmail.trim());
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`ZeroBounce HTTP ${response.status}`);
      const result = await response.json() as { status?: string; sub_status?: string };
      const status = String(result.status || "").toLowerCase();
      if (status === "valid") return { status: "valid", reason: "zerobounce_valid" };
      if (status === "invalid" || status === "spamtrap" || status === "abuse" || status === "do_not_mail") {
        return { status: "invalid", reason: `zerobounce_${status}${result.sub_status ? `_${result.sub_status}` : ""}` };
      }
      if (status.includes("catch") || status === "catch-all") return { status: "catch_all", reason: "zerobounce_catch_all" };
      return { status: "unknown", reason: "zerobounce_unknown" };
    } catch {
      return { status: "valid", reason: "api_error_mx_verified" };
    }
  }

  const hunterKey = process.env.HUNTER_API_KEY?.trim();
  if (hunterKey) {
    try {
      const url = new URL("https://api.hunter.io/v2/email-verifier");
      url.searchParams.set("email", rawEmail.trim());
      url.searchParams.set("api_key", hunterKey);
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Hunter HTTP ${response.status}`);
      const result = await response.json() as { data?: { status?: string; result?: string } };
      const status = String(result.data?.status || result.data?.result || "").toLowerCase();
      if (status === "valid") return { status: "valid", reason: "hunter_valid" };
      if (status === "invalid" || status === "disposable") return { status: "invalid", reason: `hunter_${status}` };
      if (status === "accept_all" || status === "catch_all") return { status: "catch_all", reason: "hunter_catch_all" };
      if (status === "unknown") return { status: "unknown", reason: "hunter_unknown" };
      return { status: "unknown", reason: "hunter_unknown" };
    } catch {
      return { status: "valid", reason: "api_error_mx_verified" };
    }
  }

  return basic;
}
