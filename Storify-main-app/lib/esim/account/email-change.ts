import { ObjectId } from "mongodb";
import { audit, type AuditContext } from "@/lib/audit";
import { revokeOtherSessions } from "@/lib/auth/session-revocation";
import { connectDB, mongoose } from "@/lib/db";
import { sendEmail } from "@/lib/email/email";
import { escapeHtml } from "@/lib/email/escape-html";
import {
  CODE_MINUTES,
  MAX_ATTEMPTS,
  codeLanguage,
  looksLikeEmail,
  newLoginCode,
  normalizeEmail,
  sameHash,
  sendDecision,
} from "@/lib/esim/auth/email-code-rules";
import { keyedFingerprint } from "@/lib/esim/secrets";
import { EsimEmailChange } from "@/models/esim-email-change.model";
import { getSettings } from "@/models/settings.model";
import { changeCodeEmail, changedNoticeEmail, mayChangeOwnEmail, type EmailChangeRefusal } from "./email-change-rules";

/**
 * A shopper changes the email they sign in with (web: account profile; app:
 * Account → Profile). Two steps:
 *
 *  1. `sendEmailChangeCode`: a 6-digit code is mailed to the NEW address,
 *     good for 10 minutes; one a minute, five an hour, per account.
 *  2. `confirmEmailChange`: the right code moves the account to that address
 *     (already verified, as the code proves it is theirs), signs out every
 *     other device, logs it, and tells the OLD address — so a change the owner
 *     did not make is never a silent one. Five wrong tries void the code.
 *
 * Only the user row's email changes: sessions, social sign-ins, orders, eSIMs
 * and balance all hang on the user id. Team members and sellers are refused
 * (their email opens the back office).
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; reason: EmailChangeRefusal; retryAfterSeconds?: number };

type UserRow = { _id: ObjectId; email?: string; name?: string; role?: string | null; roles?: string[] | null; status?: string | null };

const refuse = (reason: EmailChangeRefusal, retryAfterSeconds?: number) => ({
  ok: false as const,
  reason,
  ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
});

function hashOf(userId: string, email: string, code: string) {
  return keyedFingerprint(`esim-email-change\n${userId}\n${email}\n${code}`);
}

async function users() {
  await connectDB();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database not connected");
  return db.collection<UserRow>("user");
}

async function storeName() {
  const settings = await getSettings();
  return settings.general?.storeName?.trim() || "Store";
}

function html(text: string, bold?: string) {
  const shown = bold ? escapeHtml(text).replace(escapeHtml(bold), `<b style="font-size:22px;letter-spacing:4px">${escapeHtml(bold)}</b>`) : escapeHtml(text);
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222"><p>${shown}</p></div>`;
}

export async function sendEmailChangeCode(input: {
  userId: string;
  email: string;
  locale?: string | null;
}): Promise<Result<{ email: string; resendAfterSeconds: number }>> {
  const email = normalizeEmail(input.email);
  if (!looksLikeEmail(email)) return refuse("INVALID_EMAIL");
  const collection = await users();
  const id = new ObjectId(input.userId);
  const user = await collection.findOne({ _id: id }, { projection: { email: 1, role: 1, roles: 1, status: 1 } });
  if (!user || !mayChangeOwnEmail(user)) return refuse("NOT_ALLOWED");
  if (email === normalizeEmail(user.email)) return refuse("SAME_EMAIL");
  if (await collection.findOne({ email, _id: { $ne: id } }, { projection: { _id: 1 } })) return refuse("EMAIL_TAKEN");

  const now = new Date();
  const existing = await EsimEmailChange.findOne({ user: id }).select({ sentAt: 1, windowStart: 1, sends: 1 }).lean();
  const decision = sendDecision(existing, now);
  if (!decision.ok) return refuse(decision.reason === "wait" ? "CODE_RESEND_WAIT" : "CODE_TOO_MANY", decision.retryAfterSeconds);

  const code = newLoginCode();
  const filter = existing ? { user: id, sentAt: existing.sentAt } : { user: id };
  const update = {
    $set: {
      newEmail: email,
      codeHash: hashOf(input.userId, email, code),
      attempts: 0,
      sentAt: now,
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
      purgeAt: new Date(now.getTime() + 3_600_000),
      ...(decision.newWindow ? { windowStart: now, sends: 1 } : {}),
    },
    ...(decision.newWindow ? {} : { $inc: { sends: 1 } }),
  };
  // Guarded on what was read: of two asks at once only one writes, and only that one mails.
  let written = false;
  try {
    const result = await EsimEmailChange.updateOne(filter, update, { upsert: !existing });
    written = result.modifiedCount + result.upsertedCount > 0;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  if (!written) return refuse("CODE_RESEND_WAIT", 60);

  const mail = changeCodeEmail(codeLanguage(input.locale), code, await storeName());
  const sent = await sendEmail({ to: email, subject: mail.subject, html: html(mail.text, code), text: mail.text, category: "esim-email-change" }).catch(
    (error) => {
      console.error("[esim] email change code failed:", error);
      return false;
    },
  );
  if (sent === false) console.error("[esim] email change code was not sent");
  return { ok: true, email, resendAfterSeconds: 60 };
}

export async function confirmEmailChange(input: {
  userId: string;
  code: string;
  /** The session making the change: it stays signed in, every other one ends. */
  sessionId: string;
  locale?: string | null;
  auditContext?: AuditContext;
}): Promise<Result<{ email: string }>> {
  const id = new ObjectId(input.userId);
  const collection = await users();
  const now = new Date();
  const row = await EsimEmailChange.findOne({ user: id, expiresAt: { $gt: now } }).lean();
  if (!row) return refuse("INVALID_CODE");
  if (row.attempts >= MAX_ATTEMPTS) return refuse("CODE_ATTEMPTS");
  if (!/^\d{6}$/.test(input.code.trim()) || !sameHash(hashOf(input.userId, row.newEmail, input.code.trim()), row.codeHash)) {
    await EsimEmailChange.updateOne({ _id: row._id, codeHash: row.codeHash }, { $inc: { attempts: 1 } });
    return refuse("INVALID_CODE");
  }
  // Used once: of two tries with the right code, only one takes it.
  const taken = await EsimEmailChange.findOneAndUpdate(
    { _id: row._id, codeHash: row.codeHash, attempts: { $lt: MAX_ATTEMPTS } },
    { $set: { codeHash: "used", expiresAt: now } },
  );
  if (!taken) return refuse("INVALID_CODE");

  const user = await collection.findOne({ _id: id }, { projection: { email: 1, name: 1, role: 1, roles: 1, status: 1 } });
  if (!user || !mayChangeOwnEmail(user)) return refuse("NOT_ALLOWED");
  const oldEmail = normalizeEmail(user.email);
  const email = row.newEmail;
  if (email === oldEmail) return refuse("SAME_EMAIL");
  if (await collection.findOne({ email, _id: { $ne: id } }, { projection: { _id: 1 } })) return refuse("EMAIL_TAKEN");

  try {
    await collection.updateOne({ _id: id }, { $set: { email, emailVerified: true, emailVerifiedAt: now, updatedAt: now } });
  } catch (error) {
    // The unique email index: another account took it in the meantime.
    if ((error as { code?: number }).code === 11000) return refuse("EMAIL_TAKEN");
    throw error;
  }
  await revokeOtherSessions(input.userId, input.sessionId);
  await audit(input.auditContext ?? { userId: input.userId }, {
    action: "UPDATE",
    resource: "user",
    resourceId: input.userId,
    resourceName: email,
    changes: {
      before: { email: oldEmail },
      after: { email },
      fields: ["email"],
      summary: `Changed their sign-in email from ${oldEmail} to ${email} with a code sent to the new address, and signed out every other device.`,
    },
  });

  if (oldEmail) {
    const notice = changedNoticeEmail(codeLanguage(input.locale), oldEmail, email, await storeName());
    await sendEmail({ to: oldEmail, subject: notice.subject, html: html(notice.text), text: notice.text, category: "account-security" }).catch((error) =>
      console.error("[esim] email change notice failed:", error),
    );
  }
  return { ok: true, email };
}
