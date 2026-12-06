"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { KeyRound, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CaptchaField, captchaHeaders, captchaRejected, captchaUsed } from "@/components/esim/captcha-field";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";

/**
 * Signing in with a code sent by email, on the website's sign-in page (patch
 * P91): the address and the picture code ask for a code
 * (lib/esim/auth/email-code.ts), the code from the email signs in. For a
 * shopper's account without two-factor sign-in; the others keep their
 * password, and the page says so when a code does not come.
 */

type Answer = { ok?: boolean; code?: string; message?: string; retryAfterSeconds?: number; resendAfterSeconds?: number };

async function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ ok: boolean; body: Answer }> {
  const response = await fetch(`/api/auth/esim/email-code/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  const answer = (await response.json().catch(() => ({}))) as Answer;
  return { ok: response.ok, body: answer };
}

export function EmailCodeLogin({ locale, redirectTo }: { locale: string; redirectTo: string | null }) {
  const t = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [sending, setSending] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const errorText = (answer: Answer) => {
    switch (answer.code) {
      case "CAPTCHA_INVALID":
        return t("esim.emailCode.captcha", "The picture code is wrong. Type the new one.");
      case "CODE_RESEND_WAIT":
        return t("esim.emailCode.wait", "A code was just sent. You can ask again in {seconds} s.", { seconds: answer.retryAfterSeconds ?? 60 });
      case "CODE_TOO_MANY":
        return t("esim.emailCode.tooMany", "Too many codes asked for this address. Try again later, or sign in with your password.");
      case "INVALID_CODE":
        return t("esim.emailCode.wrong", "The code is wrong or has run out.");
      case "CODE_ATTEMPTS":
        return t("esim.emailCode.attempts", "Too many wrong codes. Ask for a new one.");
      case "INVALID_EMAIL":
        return t("esim.emailCode.email", "Enter a valid email address.");
      case "ACCOUNT_INACTIVE_OR_BANNED":
        return answer.message ?? t("common.error", "Something went wrong");
      default:
        return answer.message || t("common.error", "Something went wrong");
    }
  };

  async function send() {
    if (!validEmail || sending || wait > 0) return;
    setSending(true);
    setError(null);
    try {
      const { ok, body } = await post("send", { email: email.trim(), locale }, captchaHeaders());
      if (body.code === "CAPTCHA_INVALID") captchaRejected();
      else captchaUsed();
      if (!ok) {
        if (body.retryAfterSeconds && body.code === "CODE_RESEND_WAIT") setWait(body.retryAfterSeconds);
        setError(errorText(body));
        return;
      }
      setSentTo(email.trim());
      setWait(body.resendAfterSeconds ?? 60);
    } catch {
      setError(t("common.error", "Something went wrong"));
    } finally {
      setSending(false);
    }
  }

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (!sentTo || code.length !== 6 || signingIn) return;
    setSigningIn(true);
    setError(null);
    try {
      const { ok, body } = await post("sign-in", { email: sentTo, code });
      if (!ok) {
        setError(errorText(body));
        return;
      }
      router.push(redirectTo || `/${locale}/account`);
      router.refresh();
    } catch {
      setError(t("common.error", "Something went wrong"));
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <form onSubmit={signIn} className="space-y-4">
      {error ? <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}

      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="esim-code-email">
          {t("auth.email", "Email")}
        </label>
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="esim-code-email"
            type="text"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="name@example.com"
            className="pl-10"
            value={email}
            disabled={signingIn}
            onChange={(event) => {
              setEmail(event.target.value);
              if (sentTo && event.target.value.trim() !== sentTo) setSentTo(null);
            }}
          />
        </div>
      </div>

      <CaptchaField disabled={sending || signingIn} />

      <Button type="button" variant="outline" className="w-full" disabled={!validEmail || sending || wait > 0} onClick={() => void send()}>
        {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {wait > 0
          ? t("esim.emailCode.resendIn", "Send again in {seconds} s", { seconds: wait })
          : sentTo
            ? t("esim.emailCode.resend", "Send the code again")
            : t("esim.emailCode.send", "Send me a code")}
      </Button>

      {sentTo ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t(
              "esim.emailCode.sent",
              "If {email} has a shopper account here, a 6-digit code is on its way (good for 10 minutes). Check your spam folder too. Accounts with two-step sign-in, and team accounts, sign in with their password.",
              { email: sentTo },
            )}
          </p>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="esim-code">
              {t("esim.emailCode.code", "Code from the email")}
            </label>
            <div className="relative">
              <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="esim-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                className="pl-10 tracking-[0.3em]"
                value={code}
                disabled={signingIn}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={code.length !== 6 || signingIn}>
            {signingIn ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t("auth.signIn", "Sign in")}
          </Button>
        </>
      ) : null}
    </form>
  );
}
