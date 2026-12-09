"use client";

import { useState } from "react";
import { Check, Copy, Eye, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * One card code on the shopper's order page: its last characters until they
 * ask to see it (counted on the code), then the code with a copy button and
 * the product's instructions.
 */
export function EsimCodeReveal({
  unitId,
  hint,
  instructions,
  labels,
}: {
  unitId: string;
  hint: string | null;
  instructions: string | null;
  labels: { show: string; copy: string; copied: string; failed: string };
}) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);

  const show = async () => {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(`/api/esim/me/codes/${unitId}`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as { data?: { code?: string } } | null;
      if (!response.ok || !body?.data?.code) throw new Error("reveal failed");
      setCode(body.data.code);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!code) return;
    await navigator.clipboard.writeText(code).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-sm">{code ?? hint ?? "••••"}</code>
        {code ? (
          <Button type="button" size="sm" variant="outline" onClick={copy}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? labels.copied : labels.copy}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={show} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
            {labels.show}
          </Button>
        )}
      </div>
      {error ? <p className="text-xs text-destructive">{labels.failed}</p> : null}
      {code && instructions ? <p className="whitespace-pre-line text-xs text-muted-foreground">{instructions}</p> : null}
    </div>
  );
}
