import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { RECENT_SIGN_IN_MESSAGE } from "../../../auth/recent-sign-in";

describe("setting a first password", () => {
  it("the card still recognises the store's 'sign in again' refusal", () => {
    // change-password-card.tsx shows it in the shopper's language by this phrase.
    assert.match(RECENT_SIGN_IN_MESSAGE, /sign in again/i);
    assert.ok(readFileSync("components/account/change-password-card.tsx", "utf8").includes("/sign in again/i"));
  });
});
