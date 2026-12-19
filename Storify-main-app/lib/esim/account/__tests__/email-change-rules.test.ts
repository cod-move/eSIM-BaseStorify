import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changeCodeEmail, changedNoticeEmail, EMAIL_CHANGE_MESSAGES, mayChangeOwnEmail } from "../email-change-rules";
import { ESIM_EMAIL_CHANGE_REFUSALS } from "../../../../contracts/mobile/shop/v1/esim";

describe("sign-in email change", () => {
  it("is a shopper's own, on an active account", () => {
    assert.equal(mayChangeOwnEmail({ role: "customer" }), true);
    assert.equal(mayChangeOwnEmail({}), true, "no role is a customer");
    assert.equal(mayChangeOwnEmail({ role: "customer", status: "banned" }), false);
    assert.equal(mayChangeOwnEmail({ role: "admin" }), false);
    assert.equal(mayChangeOwnEmail({ role: "customer", roles: ["vendor"] }), false);
    assert.equal(mayChangeOwnEmail(null), false);
  });

  it("mails the code in the page's language, and tells the old address both emails", () => {
    const zh = changeCodeEmail("zh", "123456", "CodSIM");
    assert.match(zh.subject, /123456/);
    assert.match(zh.text, /10 分钟/);
    const notice = changedNoticeEmail("en", "old@example.com", "new@example.com", "CodSIM");
    assert.match(notice.text, /old@example\.com/);
    assert.match(notice.text, /new@example\.com/);
  });

  it("has words for every refusal the contract names", () => {
    for (const reason of ESIM_EMAIL_CHANGE_REFUSALS) assert.ok(EMAIL_CHANGE_MESSAGES[reason], reason);
  });
});
