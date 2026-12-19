import type { ESIM_EMAIL_CHANGE_REFUSALS } from "@/contracts/mobile/shop/v1/esim";
import { CODE_MINUTES, type CodeLanguage } from "@/lib/esim/auth/email-code-rules";

/**
 * A shopper changing their sign-in email: who may, and the two emails, apart
 * from the database so they can be tested. The code rules (how long it lasts,
 * resends, wrong tries) are the sign-in code's (email-code-rules.ts).
 */

export type EmailChangeRefusal = (typeof ESIM_EMAIL_CHANGE_REFUSALS)[number];

/** English, for logs and older clients; the pages show their own words by the code. */
export const EMAIL_CHANGE_MESSAGES: Record<EmailChangeRefusal, string> = {
  INVALID_EMAIL: "Enter a valid email address.",
  SAME_EMAIL: "This is already your email.",
  EMAIL_TAKEN: "Another account already uses this email.",
  NOT_ALLOWED: "This account's email can only be changed by the store.",
  CODE_RESEND_WAIT: "A code was just sent. Wait a moment before asking again.",
  CODE_TOO_MANY: "Too many codes asked for. Try again later.",
  INVALID_CODE: "The code is wrong or has run out.",
  CODE_ATTEMPTS: "Too many wrong codes. Ask for a new one.",
};

/**
 * Only a shopper's own account changes its email here. A team member's or a
 * seller's sign-in email is the way into the store's back office: those
 * change it where Storify lets them, or ask an admin.
 */
export function mayChangeOwnEmail(user: { role?: string | null; roles?: string[] | null; status?: string | null } | null): boolean {
  if (!user) return false;
  const roles = [user.role ?? "customer", ...(user.roles ?? [])].filter(Boolean);
  if (!roles.every((role) => role === "customer")) return false;
  return (user.status ?? "active") === "active";
}

/** The code, mailed to the new address. */
export function changeCodeEmail(language: CodeLanguage, code: string, store: string): { subject: string; text: string } {
  switch (language) {
    case "zh":
      return {
        subject: `${store} 更换邮箱验证码：${code}`,
        text: `你正在把 ${store} 账户的登录邮箱换成这个邮箱，验证码是 ${code}，${CODE_MINUTES} 分钟内有效。如果不是你本人操作，请忽略这封邮件。`,
      };
    case "zh-hant":
      return {
        subject: `${store} 更換郵箱驗證碼：${code}`,
        text: `你正在把 ${store} 帳戶的登入郵箱換成這個郵箱，驗證碼是 ${code}，${CODE_MINUTES} 分鐘內有效。如果不是你本人操作，請忽略這封郵件。`,
      };
    default:
      return {
        subject: `Your ${store} email change code: ${code}`,
        text: `You are changing the email you sign in to ${store} with to this address. Your code is ${code}, good for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email.`,
      };
  }
}

/** The notice the old address gets once the change is made. */
export function changedNoticeEmail(language: CodeLanguage, oldEmail: string, newEmail: string, store: string): { subject: string; text: string } {
  switch (language) {
    case "zh":
      return {
        subject: `${store} 账户的登录邮箱已更换`,
        text: `你的 ${store} 账户登录邮箱已从 ${oldEmail} 换成 ${newEmail}，其他设备上的登录已退出。如果不是你本人操作，请立即联系客服。`,
      };
    case "zh-hant":
      return {
        subject: `${store} 帳戶的登入郵箱已更換`,
        text: `你的 ${store} 帳戶登入郵箱已從 ${oldEmail} 換成 ${newEmail}，其他裝置上的登入已登出。如果不是你本人操作，請立即聯絡客服。`,
      };
    default:
      return {
        subject: `Your ${store} sign-in email was changed`,
        text: `The email you sign in to ${store} with was changed from ${oldEmail} to ${newEmail}, and your other devices were signed out. If you did not make this change, contact support right away.`,
      };
  }
}
