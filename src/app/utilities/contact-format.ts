/**
 * US phone formatting and standard email validation for sign-up forms.
 * WCDemoRegister (functions/WCDemoRegister.js) applies the same rules on the
 * server — keep the two in step.
 */

// ------------------------------------------------------------------ US phone

/** Up to 10 national digits; a leading US country code "1" is dropped. */
export function usPhoneDigits(input: string): string {
  let d = (input || '').replace(/\D/g, '');
  if (d.startsWith('1')) d = d.slice(1); // +1 / 1- country code (US area codes never start with 1)
  return d.slice(0, 10);
}

/**
 * As-you-type US format: "(555", "(555) 12", "(202) 555-0143".
 * The closing parenthesis appears only once the 4th digit is typed, so
 * backspacing never gets stuck on a separator.
 */
export function formatUsPhone(input: string): string {
  const d = usPhoneDigits(input);
  if (!d) return '';
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** '' when valid, otherwise the message to show. NANP: area code and exchange start with 2–9. */
export function usPhoneError(input: string): string {
  const d = usPhoneDigits(input);
  if (!d) return 'Phone number is required.';
  if (d.length < 10) return 'Enter a 10-digit US phone number, e.g. (202) 555-0143.';
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d) || /^\d11/.test(d)) return 'Enter a valid US phone number. The area code and the next 3 digits can\'t start with 0 or 1.';
  return '';
}

// ------------------------------------------------------------------ email

// RFC 5322 "atext" characters allowed in the local part (dots handled separately).
const LOCAL_ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const TLD = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;

/**
 * '' when valid, otherwise the message to show. Practical RFC 5321/5322 rules:
 * one "@", local part ≤ 64 chars without leading/trailing/double dots, domain of
 * ≥ 2 labels (each ≤ 63 chars, no leading/trailing hyphen) with an alphabetic
 * TLD, whole address ≤ 254 chars.
 */
export function emailError(input: string): string {
  const email = (input || '').trim();
  if (!email) return 'Email address is required.';
  if (/\s/.test(email)) return 'Email address cannot contain spaces.';
  if (email.length > 254) return 'Email address is too long.';
  const at = email.split('@');
  if (at.length !== 2) return 'Enter a valid email address, e.g. name@company.com.';
  const [local, domain] = at;
  if (!local || local.length > 64) return 'Enter a valid email address, e.g. name@company.com.';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return 'The part before "@" cannot start or end with a dot, or contain two dots in a row.';
  }
  if (!local.split('.').every((part) => LOCAL_ATEXT.test(part))) return 'The part before "@" contains characters that aren\'t allowed.';
  const labels = domain.split('.');
  if (domain.length > 253 || labels.length < 2 || !labels.every((l) => DOMAIN_LABEL.test(l)) || !TLD.test(labels[labels.length - 1])) {
    return 'Enter a valid email domain, e.g. name@company.com.';
  }
  return '';
}

export function normalizeEmail(input: string): string {
  return (input || '').trim().toLowerCase();
}
