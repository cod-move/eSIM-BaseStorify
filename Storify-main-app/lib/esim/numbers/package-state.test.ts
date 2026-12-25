import { test } from "node:test";
import assert from "node:assert/strict";
import { packageNotStarted } from "./install";

test("an automatic package with no dates and no data has not started", () => {
  assert.equal(packageNotStarted({ status: "active", activatedAt: null, expiresAt: null, totalBytes: 0, leftBytes: 0 }), true);
  assert.equal(packageNotStarted({ status: "active", activatedAt: null, expiresAt: null, totalBytes: null, leftBytes: null }), true);
});

test("a running, used-up or ordered package is not one", () => {
  const at = new Date("2026-12-25T00:00:00Z");
  assert.equal(packageNotStarted({ status: "active", activatedAt: at, expiresAt: null, totalBytes: 0, leftBytes: 0 }), false);
  assert.equal(packageNotStarted({ status: "active", activatedAt: null, expiresAt: at, totalBytes: 0, leftBytes: 0 }), false);
  assert.equal(packageNotStarted({ status: "active", activatedAt: null, expiresAt: null, totalBytes: 1024000, leftBytes: 0 }), false);
  assert.equal(packageNotStarted({ status: "ordered", activatedAt: null, expiresAt: null, totalBytes: 0, leftBytes: 0 }), false);
});
