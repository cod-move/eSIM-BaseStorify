/**
 * Card codes pasted by an admin (pure): one code per line, kept as written
 * apart from the spaces around it — a line may be a card number and its
 * password together ("1234 5678 / ABCD"), which the buyer gets as one code.
 */

export const MAX_CODE_LENGTH = 500;
export const MAX_CODES_PER_IMPORT = 5000;

export interface ParsedCodes {
  codes: string[];
  /** Lines repeated in the paste (1-based line numbers of the later copies). */
  repeated: number[];
  /** Lines too long to be a code. */
  tooLong: number[];
}

export function parseCodes(text: string): ParsedCodes {
  const seen = new Set<string>();
  const result: ParsedCodes = { codes: [], repeated: [], tooLong: [] };
  text.split(/\r?\n/).forEach((raw, index) => {
    const code = raw.trim();
    if (!code) return;
    if (code.length > MAX_CODE_LENGTH) {
      result.tooLong.push(index + 1);
      return;
    }
    const key = normalizeCode(code);
    if (seen.has(key)) {
      result.repeated.push(index + 1);
      return;
    }
    seen.add(key);
    result.codes.push(code);
  });
  return result;
}

/** What makes two codes the same: case and inner spacing do not. */
export function normalizeCode(code: string): string {
  return code.trim().replace(/\s+/g, " ").toUpperCase();
}

/** The last characters of a code, for lists: "••••AB12". */
export function codeHint(code: string): string {
  const compact = code.replace(/\s+/g, "");
  if (compact.length <= 4) return "••••";
  return `••••${compact.slice(-4)}`;
}

/**
 * How many units each pool's lines ask for, against what is left: the
 * pools that cannot cover their lines. Pure, for the cart and checkout.
 */
export function shortPools(wanted: Map<string, number>, left: Map<string, number>): string[] {
  return [...wanted.entries()].filter(([pool, count]) => (left.get(pool) ?? 0) < count).map(([pool]) => pool);
}
