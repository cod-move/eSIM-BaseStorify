import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_ATTEMPTS,
  RESEND_SECONDS,
  SENDS_PER_HOUR,
  codeEmail,
  codeLanguage,
  hashLoginCode,
  mayUseEmailCode,
  newLoginCode,
  sameHash,
  sendDecision,
} from "../email-code-rules";
import { signInMethod } from "../../account/sign-in-method";

const now = new Date("2026-12-06T12:00:00Z");
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

describe("email sign-in codes", () => {
  it("makes 6-digit codes and keeps only a keyed hash tied to the address", () => {
    for (let i = 0; i < 50; i++) assert.match(newLoginCode(), /^\d{6}$/);
    const hash = hashLoginCode("a@b.co", "123456", "secret");
    assert.ok(sameHash(hash, hashLoginCode("a@b.co", "123456", "secret")));
    assert.ok(!sameHash(hash, hashLoginCode("a@b.co", "123457", "secret")));
    assert.ok(!sameHash(hash, hashLoginCode("c@b.co", "123456", "secret")), "another address");
    assert.ok(!sameHash(hash, hashLoginCode("a@b.co", "123456", "other")), "another secret");
    assert.ok(!sameHash(hash, "used"));
    assert.ok(MAX_ATTEMPTS >= 3);
  });

  it("sends one code a minute and five an hour per address", () => {
    assert.deepEqual(sendDecision(null, now), { ok: true, newWindow: true });
    const wait = sendDecision({ sentAt: ago(20), windowStart: ago(20), sends: 1 }, now);
    assert.deepEqual(wait, { ok: false, reason: "wait", retryAfterSeconds: RESEND_SECONDS - 20 });
    assert.deepEqual(sendDecision({ sentAt: ago(61), windowStart: ago(600), sends: 2 }, now), { ok: true, newWindow: false });
    const full = sendDecision({ sentAt: ago(120), windowStart: ago(1800), sends: SENDS_PER_HOUR }, now);
    assert.deepEqual(full, { ok: false, reason: "too_many", retryAfterSeconds: 1800 });
    assert.deepEqual(sendDecision({ sentAt: ago(120), windowStart: ago(3600), sends: SENDS_PER_HOUR }, now), { ok: true, newWindow: true });
  });

  it("is for active shoppers without two-factor sign-in only", () => {
    assert.equal(mayUseEmailCode({ role: "customer", status: "active" }), true);
    assert.equal(mayUseEmailCode({}), true, "an account with no role or status is a shopper's");
    assert.equal(mayUseEmailCode({ role: "customer", twoFactorEnabled: true }), false);
    assert.equal(mayUseEmailCode({ role: "admin" }), false);
    assert.equal(mayUseEmailCode({ role: "customer", roles: ["customer", "vendor"] }), false);
    assert.equal(mayUseEmailCode({ role: "customer", status: "banned" }), false);
    assert.equal(mayUseEmailCode(null), false);
  });

  it("mails the code in the page's language", () => {
    assert.equal(codeLanguage("zh-hant"), "zh-hant");
    assert.equal(codeLanguage("zh"), "zh");
    assert.equal(codeLanguage("de"), "en");
    assert.equal(codeLanguage(null), "en");
    const zh = codeEmail("zh", "042917", "CodSIM");
    assert.match(zh.subject, /042917/);
    assert.match(zh.text, /10 分钟/);
    assert.match(codeEmail("en", "042917", "CodSIM").text, /042917/);
  });

  it("names the sign-in in the log", () => {
    assert.equal(signInMethod("/esim/email-code/sign-in"), "email-code");
    assert.equal(signInMethod("/sign-in/email"), "password");
  });
});
