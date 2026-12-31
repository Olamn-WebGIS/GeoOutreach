import { resolveMx } from "dns/promises";

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email);
}

export async function hasMxRecord(email: string): Promise<boolean> {
  if (!isValidEmailFormat(email)) return false;
  try {
    const domain = email.split("@")[1];
    const records = await resolveMx(domain);
    return records.length > 0;
  } catch {
    return false;
  }
}
