const blockedDomains = [".gov", ".gov.uk", ".mil", ".edu", ".ac.uk"];
const blockedKeywords =
  /(?:ministry|municipality|municipal council|county council|city of|federal|department of|public utility|university|government|council)/i;

export function normalizeDomain(value: string): string {
  try {
    const url = new URL(value.startsWith("http") ? value : `https://${value}`);
    return url.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return value.toLowerCase().replace(/^www\./, "").replace(/\/.*$/, "");
  }
}

export function isPrivateFirm(website: string, companyName = ""): boolean {
  const domain = normalizeDomain(website);
  if (!domain) return false;
  if (blockedDomains.some((suffix) => domain.endsWith(suffix))) return false;
  if (blockedKeywords.test(companyName)) return false;
  if (blockedKeywords.test(domain)) return false;
  return true;
}
