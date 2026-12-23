/**
 * Which balance notice a number's credit calls for. Pure, tested.
 * At or under 0.02 (2 cents of the card currency) the line runs low; at or
 * under 0 it is cut off until recharged. An unknown balance sends nothing.
 */

export type BalanceAlert = "low" | "empty";

export const LOW_BALANCE_MINOR = 2;

export function balanceAlertOf(balanceMinor: number | null | undefined): BalanceAlert | null {
  if (typeof balanceMinor !== "number" || !Number.isFinite(balanceMinor)) return null;
  if (balanceMinor <= 0) return "empty";
  if (balanceMinor <= LOW_BALANCE_MINOR) return "low";
  return null;
}

/** Under 0.05 the shopper's number list marks the credit as low: earlier than the notices are sent. */
export const LIST_LOW_BALANCE_MINOR = 5;

/**
 * How the number lists (web and app) mark a number's credit: under 0.05 low,
 * at or under 0 cut off until recharged. A blocked number has its own label
 * and cannot be recharged, so it is not told to; an unknown balance is not marked.
 */
export function listBalanceLevel(balanceMinor: number | null | undefined, blocked?: boolean | null): BalanceAlert | null {
  if (blocked || typeof balanceMinor !== "number" || !Number.isFinite(balanceMinor)) return null;
  if (balanceMinor <= 0) return "empty";
  return balanceMinor < LIST_LOW_BALANCE_MINOR ? "low" : null;
}

/** "2026-11-20": the UTC day a notice counts against, so each kind goes out once a day. */
export const alertDay = (now: Date): string => now.toISOString().slice(0, 10);

/**
 * One spell of a low (or empty) balance and the notices it has had. A spell
 * gets two: on its first day and two days later (day 3), then nothing until
 * it ends. It ends when the balance is read above the limit (a low spell also
 * ends when the line is cut off, and an empty one when it is recharged to
 * merely low), so the next spell starts again from the first notice.
 */
export interface AlertSpell {
  /** The day the spell's first notice went out. */
  startedOn?: string | null;
  /** Notices sent in the spell; missing on numbers from before spells. */
  sent?: number | null;
  /** The day the last notice went out (the old once-a-day field). */
  lastOn?: string | null;
}

export const SPELL_NOTICES = 2;
/** The second notice waits this many days after the first: day 1, then day 3. */
export const REMINDER_AFTER_DAYS = 2;

const dayNumber = (day: string): number => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

/** The notices sent so far: a number the old daily sender already wrote to counts as done. */
export function spellSent(spell: AlertSpell | null | undefined): number {
  if (typeof spell?.sent === "number") return spell.sent;
  return spell?.lastOn ? SPELL_NOTICES : 0;
}

/** Whether today's run sends the spell its next notice. */
export function spellNoticeDue(spell: AlertSpell | null | undefined, day: string): boolean {
  const sent = spellSent(spell);
  if (sent === 0) return true;
  if (sent >= SPELL_NOTICES || !spell?.startedOn || spell.lastOn === day) return false;
  return dayNumber(day) - dayNumber(spell.startedOn) >= REMINDER_AFTER_DAYS;
}

/** The spells a balance reading ends: both above the limit, the other kind's while one runs. */
export function spellsEndedBy(kind: BalanceAlert | null): BalanceAlert[] {
  if (kind === null) return ["low", "empty"];
  return kind === "low" ? ["empty"] : ["low"];
}
