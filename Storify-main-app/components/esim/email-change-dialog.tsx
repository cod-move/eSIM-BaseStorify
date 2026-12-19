"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast-notification";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useRouter } from "@/hooks/use-locale-navigation";
import { ApiClientError, apiClient, describeApiError, refusalMessage } from "@/lib/api/client";
import { authClient } from "@/lib/auth/auth-client";

const REASONS = ["INVALID_EMAIL", "SAME_EMAIL", "EMAIL_TAKEN", "NOT_ALLOWED", "CODE_RESEND_WAIT", "CODE_TOO_MANY", "INVALID_CODE", "CODE_ATTEMPTS"] as const;
type Reason = (typeof REASONS)[number];

const FALLBACK: Record<Reason, string> = {
  INVALID_EMAIL: "Enter a valid email address.",
  SAME_EMAIL: "This is already your email.",
  EMAIL_TAKEN: "Another account already uses this email.",
  NOT_ALLOWED: "This account's email can only be changed by the store. Contact support.",
  CODE_RESEND_WAIT: "A code was just sent. Wait a moment before asking again.",
  CODE_TOO_MANY: "Too many codes asked for. Try again in an hour.",
  INVALID_CODE: "The code is wrong or has run out.",
  CODE_ATTEMPTS: "Too many wrong codes. Ask for a new one.",
};

function reasonOf(error: unknown): Reason | null {
  if (!(error instanceof ApiClientError)) return null;
  const value = error.errors?._error?.[0] ?? error.message;
  return (REASONS as readonly string[]).includes(value) ? (value as Reason) : null;
}

/**
 * "Change" beside the profile's sign-in email (patch P95): the new address,
 * then the code mailed to it (POST /api/esim/me/email/code, then
 * /api/esim/me/email — lib/esim/account/email-change.ts). Other devices are
 * signed out and the old address is told; this one stays signed in.
 */
export function EsimEmailChangeButton({ currentEmail }: { currentEmail: string }) {
  const t = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function explain(error: unknown) {
    const reason = reasonOf(error);
    setProblem(
      reason
        ? t(`esim.emailChange.reasons.${reason}`, FALLBACK[reason])
        : (refusalMessage(error) ?? describeApiError(error, t("esim.emailChange.failed", "Something went wrong. Try again."))),
    );
  }

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setEmail("");
      setSentTo(null);
      setCode("");
      setProblem(null);
    }
  }

  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await apiClient.post<{ email: string; resendAfterSeconds: number }>("/api/esim/me/email/code", { email: email.trim(), locale });
      setSentTo(result.email);
      setCode("");
      setWait(result.resendAfterSeconds);
    } catch (error) {
      explain(error);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await apiClient.post<{ email: string }>("/api/esim/me/email", { code: code.trim(), locale });
      // The session's cached copy still has the old address for a few minutes: read it afresh.
      await authClient.getSession({ query: { disableCookieCache: true } }).catch(() => null);
      toast.success(t("esim.emailChange.done", "Your email is now {email}", { email: result.email }));
      reset(false);
      router.refresh();
    } catch (error) {
      explain(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => setOpen(true)}>
        {t("esim.emailChange.button", "Change")}
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("esim.emailChange.title", "Change email")}</DialogTitle>
            <DialogDescription>
              {sentTo
                ? t("esim.emailChange.sent", "We sent a 6-digit code to {email}. It is good for 10 minutes.", { email: sentTo })
                : t(
                    "esim.emailChange.hint",
                    "We'll send a 6-digit code to the new email. Once you enter it, you sign in with the new email, and your other devices are signed out.",
                  )}
            </DialogDescription>
          </DialogHeader>
          {sentTo ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                // The dialog sits inside the profile form in React's tree: its submit must not reach that form.
                event.stopPropagation();
                void confirm();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="esim-email-code">{t("esim.emailChange.code", "Code")}</Label>
                <Input
                  id="esim-email-code"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                    setProblem(null);
                  }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  className="h-11 tracking-[0.3em]"
                />
                {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row-reverse">
                <Button type="submit" disabled={busy || !/^\d{6}$/.test(code)}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {t("esim.emailChange.confirm", "Change email")}
                </Button>
                <Button type="button" variant="ghost" disabled={busy || wait > 0} onClick={() => void send()}>
                  {wait > 0 ? t("esim.emailChange.resendIn", "Send again in {seconds}s", { seconds: wait }) : t("esim.emailChange.resend", "Send again")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setSentTo(null);
                    setProblem(null);
                  }}
                >
                  {t("esim.emailChange.back", "Use another email")}
                </Button>
              </div>
            </form>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                // The dialog sits inside the profile form in React's tree: its submit must not reach that form.
                event.stopPropagation();
                void send();
              }}
            >
              <p className="text-sm text-muted-foreground">{t("esim.emailChange.current", "Current email: {email}", { email: currentEmail })}</p>
              <div className="space-y-2">
                <Label htmlFor="esim-email-new">{t("esim.emailChange.newEmail", "New email")}</Label>
                <Input
                  id="esim-email-new"
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setProblem(null);
                  }}
                  autoComplete="email"
                  autoFocus
                  className="h-11"
                />
                {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
              </div>
              <Button type="submit" className="w-full" disabled={busy || !email.trim()}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t("esim.emailChange.send", "Send code")}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
