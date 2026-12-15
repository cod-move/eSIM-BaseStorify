import { randomInt } from "node:crypto";

/**
 * Gift card codes: 16 characters in four groups, "K7QM-3XRD-9PWB-T2HC", from
 * an alphabet without the look-alikes 0/O, 1/I/L and 5/S (29 symbols, so about
 * 77 bits — far past guessing, and the redeem route is rate limited too).
 * Whatever the shopper types is read case-blind, with spaces and dashes
 * ignored. Pure.
 */

export const GIFT_CODE_ALPHABET = "ABCDEFGHJKMNPQRTUVWXYZ2346789";
const GROUPS = 4;
const GROUP_SIZE = 4;

export function newGiftCode(): string {
  const groups: string[] = [];
  for (let group = 0; group < GROUPS; group += 1) {
    let text = "";
    for (let index = 0; index < GROUP_SIZE; index += 1) text += GIFT_CODE_ALPHABET[randomInt(GIFT_CODE_ALPHABET.length)];
    groups.push(text);
  }
  return groups.join("-");
}

/** The code as stored and fingerprinted: upper case, no spaces or dashes; null when it cannot be one. */
export function normalizeGiftCode(input: string): string | null {
  const plain = String(input ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (plain.length !== GROUPS * GROUP_SIZE) return null;
  for (const symbol of plain) if (!GIFT_CODE_ALPHABET.includes(symbol)) return null;
  return plain;
}

/** "K7QM3XRD9PWBT2HC" → "K7QM-3XRD-9PWB-T2HC". */
export function formatGiftCode(plain: string): string {
  return plain.match(new RegExp(`.{1,${GROUP_SIZE}}`, "g"))?.join("-") ?? plain;
}
