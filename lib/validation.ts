/** Valid US state/territory 2-letter codes (50 states + DC + territories) */
export const VALID_US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK",
  "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC",
  "PR", "GU", "VI", "AS", "MP", // Territories
]);

export function isValidStateCode(code: string): boolean {
  return VALID_US_STATE_CODES.has(code.toUpperCase());
}

/** Common TLD typos to reject (e.g., .con instead of .com) */
const INVALID_TLD_TYPOS = [".con", ".cmo", ".comn", ".coom", ".comm", ".neto", ".orgn"];

/**
 * Validate email has a valid TLD (rejects common typos like .con).
 */
export function isValidEmailTld(email: string): boolean {
  const parts = email.toLowerCase().split("@");
  if (parts.length !== 2) return false;
  const domain = parts[1];
  const tld = "." + domain.split(".").pop()?.toLowerCase();
  return !INVALID_TLD_TYPOS.includes(tld) && /^\.[a-z]{2,}$/.test(tld);
}

/**
 * Luhn algorithm for validating card numbers.
 * Returns true if the card number passes the Luhn check.
 */
export function luhnCheck(cardNumber: string): boolean {
  const digits = cardNumber.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;

  let sum = 0;
  let isEven = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = parseInt(digits[i], 10);
    if (isEven) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    isEven = !isEven;
  }
  return sum % 10 === 0;
}

/**
 * Check if card number has a valid format and passes Luhn.
 * Supports Visa (4), Mastercard (51-55, 2221-2720), Amex (34, 37), Discover (6011, 65).
 */
export function isValidCardNumber(cardNumber: string): boolean {
  const digits = cardNumber.replace(/\D/g, "");
  if (digits.length !== 16 && digits.length !== 15) return false;

  // Amex: 15 digits, starts with 34 or 37
  if (digits.length === 15) {
    if (!digits.startsWith("34") && !digits.startsWith("37")) return false;
    return luhnCheck(digits);
  }

  // 16-digit cards: Visa, Mastercard, Discover
  const validPrefix =
    digits.startsWith("4") || // Visa
    (digits.startsWith("5") && parseInt(digits[1], 10) >= 1 && parseInt(digits[1], 10) <= 5) || // Mastercard 51-55
    (digits.startsWith("2") && parseInt(digits.substring(0, 4), 10) >= 2221 && parseInt(digits.substring(0, 4), 10) <= 2720) || // Mastercard 2221-2720
    digits.startsWith("6011") || // Discover
    (digits.startsWith("65") && digits.length === 16); // Discover

  if (!validPrefix) return false;
  return luhnCheck(digits);
}
