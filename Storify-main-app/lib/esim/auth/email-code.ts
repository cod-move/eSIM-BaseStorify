import "server-only";

import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { revokeUnprovenAccountAccess } from "better-auth/db";
import * as z from "zod";
import { connectDB } from "@/lib/db";
import { EsimLoginCode } from "@/models/esim-login-code.model";
import {
  CODE_MINUTES,
  MAX_ATTEMPTS,
  codeEmail,
  codeLanguage,
  hashLoginCode,
  looksLikeEmail,
  mayUseEmailCode,
  newLoginCode,
  normalizeEmail,
  sameHash,
  sendDecision,
} from "./email-code-rules";

/**
 * Signing in with a code sent by email (the website's sign-in page, patch P91).
 *
 * Better Auth's own email-OTP plugin brings password reset, email change and
 * email verification by code with it, around the store's own rules for those;
 * this is just the two endpoints:
 *
 *  - POST /api/auth/esim/email-code/send { email, locale? }: after the picture
 *    code (when the store asks for one), a 6-digit code good for 10 minutes is
 *    mailed to an active shopper's account without two-factor sign-in. The
 *    answer is the same for any address, account or not; one address gets a
 *    code a minute, five an hour.
 *  - POST /api/auth/esim/email-code/sign-in { email, code }: the right code
 *    opens a session like a password would (Storify's session hooks still
 *    refuse a banned or inactive account). Five wrong tries void the code.
 *    An account whose address was never verified is verified by it, and
 *    anything it had before (a password someone else may have set, sessions)
 *    is removed first, as Better Auth does for its own email sign-ins.
 */

const SendBody = z.object({ email: z.string().max(254), locale: z.string().max(10).optional() });
const SignInBody = z.object({ email: z.string().max(254), code: z.string().trim().regex(/^\d{6}$/) });

type UserRow = {
  id: string;
  email: string;
  name?: string;
  role?: string | null;
  roles?: string[] | null;
  status?: string | null;
  twoFactorEnabled?: boolean | null;
  emailVerified?: boolean;
} & Record<string, unknown>;

export function esimEmailCode(): BetterAuthPlugin {
  return {
    id: "esim-email-code",
    rateLimit: [
      { pathMatcher: (path) => path === "/esim/email-code/send", window: 600, max: 10 },
      { pathMatcher: (path) => path === "/esim/email-code/sign-in", window: 300, max: 10 },
    ],
    endpoints: {
      esimEmailCodeSend: createAuthEndpoint("/esim/email-code/send", { method: "POST", body: SendBody, requireHeaders: true }, async (ctx) => {
        const email = normalizeEmail(ctx.body.email);
        if (!looksLikeEmail(email)) throw new APIError("BAD_REQUEST", { message: "Enter a valid email address.", code: "INVALID_EMAIL" });

        const { captchaEnabled, consumeCaptcha } = await import("@/lib/esim/captcha/service");
        const headers = ctx.request?.headers ?? ctx.headers;
        if (captchaEnabled() && !headers?.get("expo-origin") && !(await consumeCaptcha(headers))) {
          throw new APIError("BAD_REQUEST", { message: "The picture code is wrong or has run out.", code: "CAPTCHA_INVALID" });
        }

        await connectDB();
        const now = new Date();
        const existing = await EsimLoginCode.findOne({ email }).select({ sentAt: 1, windowStart: 1, sends: 1 }).lean();
        const decision = sendDecision(existing, now);
        if (!decision.ok) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: decision.reason === "wait" ? "A code was just sent. Wait a moment before asking again." : "Too many codes asked for. Try again later.",
            code: decision.reason === "wait" ? "CODE_RESEND_WAIT" : "CODE_TOO_MANY",
            retryAfterSeconds: decision.retryAfterSeconds,
          });
        }

        const code = newLoginCode();
        const codeHash = hashLoginCode(email, code, ctx.context.secret);
        const expiresAt = new Date(now.getTime() + CODE_MINUTES * 60_000);
        const purgeAt = new Date(now.getTime() + 3_600_000);
        // Guarded on what was read: of two asks at once only one writes, and only that one mails.
        const filter = existing ? { email, sentAt: existing.sentAt } : { email };
        const update = {
          $set: { codeHash, attempts: 0, sentAt: now, expiresAt, purgeAt, ...(decision.newWindow ? { windowStart: now, sends: 1 } : {}) },
          ...(decision.newWindow ? {} : { $inc: { sends: 1 } }),
        };
        let written = false;
        try {
          const result = await EsimLoginCode.updateOne(filter, update, { upsert: !existing });
          written = result.modifiedCount + result.upsertedCount > 0;
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
        }
        if (!written) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "A code was just sent. Wait a moment before asking again.", code: "CODE_RESEND_WAIT", retryAfterSeconds: 60 });
        }

        const user = (await ctx.context.internalAdapter.findUserByEmail(email))?.user as UserRow | undefined;
        if (user && mayUseEmailCode(user)) {
          const [{ sendEmail }, { escapeHtml }, { getSettings }] = await Promise.all([
            import("@/lib/email/email"),
            import("@/lib/email/escape-html"),
            import("@/models/settings.model"),
          ]);
          const settings = await getSettings();
          const store = settings.general?.storeName?.trim() || "Store";
          let locale = ctx.body.locale ?? null;
          if (!locale) {
            const { localeOfAuthRequest } = await import("@/lib/auth/passwordless-sign-up");
            locale = localeOfAuthRequest(null, headers ?? undefined);
          }
          const mail = codeEmail(codeLanguage(locale), code, store);
          const shown = escapeHtml(mail.text).replace(
            escapeHtml(code),
            `<b style="font-size:22px;letter-spacing:4px">${escapeHtml(code)}</b>`,
          );
          await sendEmail({
            to: user.email,
            subject: mail.subject,
            html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222"><p>${shown}</p></div>`,
            category: "esim-login-code",
          }).catch((error) => console.error("[esim] sign-in code email failed:", error));
        }
        return ctx.json({ ok: true, resendAfterSeconds: 60 });
      }),

      esimEmailCodeSignIn: createAuthEndpoint("/esim/email-code/sign-in", { method: "POST", body: SignInBody, requireHeaders: true }, async (ctx) => {
        const email = normalizeEmail(ctx.body.email);
        const wrong = () => new APIError("BAD_REQUEST", { message: "The code is wrong or has run out.", code: "INVALID_CODE" });
        await connectDB();
        const now = new Date();
        const row = await EsimLoginCode.findOne({ email, expiresAt: { $gt: now } }).lean();
        if (!row) throw wrong();
        if (row.attempts >= MAX_ATTEMPTS) {
          throw new APIError("BAD_REQUEST", { message: "Too many wrong codes. Ask for a new one.", code: "CODE_ATTEMPTS" });
        }
        const given = hashLoginCode(email, ctx.body.code, ctx.context.secret);
        if (!sameHash(given, row.codeHash)) {
          await EsimLoginCode.updateOne({ _id: row._id, codeHash: row.codeHash }, { $inc: { attempts: 1 } });
          throw wrong();
        }
        // Used once: of two tries with the right code, only one takes it.
        const taken = await EsimLoginCode.findOneAndUpdate(
          { _id: row._id, codeHash: row.codeHash, attempts: { $lt: MAX_ATTEMPTS } },
          { $set: { codeHash: "used", expiresAt: now } },
        );
        if (!taken) throw wrong();

        const found = await ctx.context.internalAdapter.findUserByEmail(email);
        const user = found?.user as UserRow | undefined;
        if (!user || !mayUseEmailCode(user)) throw wrong();
        if (!user.emailVerified) {
          await revokeUnprovenAccountAccess(ctx, user.id);
          await ctx.context.internalAdapter.updateUser(user.id, { emailVerified: true });
          user.emailVerified = true;
        }
        const session = await ctx.context.internalAdapter.createSession(user.id);
        if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not sign in." });
        await setSessionCookie(ctx, { session, user: user as never });
        return ctx.json({ ok: true, user: { id: user.id, email: user.email, name: user.name ?? "", role: user.role ?? "customer" } });
      }),
    },
  };
}
