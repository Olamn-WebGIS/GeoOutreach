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
  return verifyEmailBasic(rawEmail);
}
