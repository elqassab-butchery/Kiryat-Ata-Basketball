/**
 * An account's email field holds one address or several, separated by commas
 * (or semicolons / spaces). These helpers read and write that list.
 */

const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

/// Every valid address in the field, lower-cased, without repeats.
export function emailList(value: string | null | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  for (const part of value.split(/[,;\s]+/)) {
    const address = part.trim().toLowerCase();
    if (address && EMAIL.test(address)) seen.add(address);
  }
  return [...seen];
}

/// True when the text is one or more valid addresses and nothing else.
export function isEmailList(value: string): boolean {
  const parts = value.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => EMAIL.test(p));
}

/// The stored form: "a@x.com, b@y.com", or null when empty.
export function joinEmails(value: string | null | undefined): string | null {
  const list = emailList(value);
  return list.length ? list.join(', ') : null;
}

/// a***i@gmail.com — for showing an address without giving it away.
export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!domain) return email;
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}
