import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Signing in with a code sent by email (the website's sign-in page), the
 * arithmetic apart from the database so it can be tested: the code, how it is
 * kept, when another may be sent, and when a wrong one ends it.
 */

/** Minutes a code stays good. */
export const CODE_MINUTES = 10;
/** Seconds before another code may be sent to the same address. */
export const RESEND_SECONDS = 60;
/** Codes one address may be sent within an hour. */
export const SENDS_PER_HOUR = 5;
/** Wrong tries before the code is void and a new one has to be asked for. */
export const MAX_ATTEMPTS = 5;

export function newLoginCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

/** What is kept in place of the code: tied to the address, under the server's secret. */
export function hashLoginCode(email: string, code: string, secret: string): string {
  return createHmac("sha256", secret).update(`${email}\n${code}`, "utf8").digest("hex");
}

export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

export interface SentCodeState {
  sentAt: Date;
  /** Start of the hour the sends are counted in. */
  windowStart: Date;
  sends: number;
}

export type SendDecision = { ok: true; newWindow: boolean } | { ok: false; reason: "wait" | "too_many"; retryAfterSeconds: number };

/** Whether another code may go to an address that was last sent `state`. */
export function sendDecision(state: SentCodeState | null, now: Date): SendDecision {
  if (!state) return { ok: true, newWindow: true };
  const sinceSent = (now.getTime() - state.sentAt.getTime()) / 1000;
  if (sinceSent < RESEND_SECONDS) return { ok: false, reason: "wait", retryAfterSeconds: Math.ceil(RESEND_SECONDS - sinceSent) };
  const windowAge = (now.getTime() - state.windowStart.getTime()) / 1000;
  if (windowAge >= 3600) return { ok: true, newWindow: true };
  if (state.sends >= SENDS_PER_HOUR) return { ok: false, reason: "too_many", retryAfterSeconds: Math.ceil(3600 - windowAge) };
  return { ok: true, newWindow: false };
}

/**
 * Who may sign in with an emailed code: an active shopper's account without a
 * second factor. A team member's, a seller's, or an account with two-factor
 * sign-in keeps its password (and second factor): one email is not enough for those.
 */
export function mayUseEmailCode(user: { role?: string | null; roles?: string[] | null; status?: string | null; twoFactorEnabled?: boolean | null } | null): boolean {
  if (!user) return false;
  const roles = [user.role ?? "customer", ...(user.roles ?? [])].filter(Boolean);
  if (!roles.every((role) => role === "customer")) return false;
  if ((user.status ?? "active") !== "active") return false;
  return !user.twoFactorEnabled;
}

export type CodeLanguage = "zh" | "zh-hant" | "en";

export function codeLanguage(locale: string | null | undefined): CodeLanguage {
  const value = (locale ?? "").toLowerCase();
  if (value === "zh-hant" || value === "zh-tw" || value === "zh-hk") return "zh-hant";
  if (value.startsWith("zh")) return "zh";
  return "en";
}

/** The email, in the page's language. */
export function codeEmail(language: CodeLanguage, code: string, store: string): { subject: string; text: string } {
  switch (language) {
    case "zh":
      return {
        subject: `${store} 登录验证码：${code}`,
        text: `你的登录验证码是 ${code}，${CODE_MINUTES} 分钟内有效。如果不是你本人操作，请忽略这封邮件，你的账号不会有任何变化。`,
      };
    case "zh-hant":
      return {
        subject: `${store} 登入驗證碼：${code}`,
        text: `你的登入驗證碼是 ${code}，${CODE_MINUTES} 分鐘內有效。如果不是你本人操作，請忽略這封郵件，你的帳號不會有任何變化。`,
      };
    default:
      return {
        subject: `Your ${store} sign-in code: ${code}`,
        text: `Your sign-in code is ${code}. It is good for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email: nothing changes on your account.`,
      };
  }
}
