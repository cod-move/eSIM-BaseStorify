import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { iccidKey, parseBlankCards } from "../import";

describe("parseBlankCards", () => {
  it("reads one card a line, skips the header, keeps a repeated ICCID once", () => {
    const { cards, problems } = parseBlankCards(
      [
        "ICCID LPA PIN1 PUK1 PIN2 PUK2",
        "8937204017171234567 LPA:1$rsp.example.com$AAA-111 1234 12345678 5678 87654321",
        "",
        "8937204017171234568F\tLPA:1$rsp.example.com$BBB-222",
        "8937204017171234567F LPA:1$rsp.example.com$CCC-333",
        "12345 LPA:1$rsp.example.com$DDD",
      ].join("\n"),
    );
    assert.deepEqual(
      cards.map((card) => [card.line, card.iccid, card.lpa, card.pin1]),
      [
        [2, "8937204017171234567", "LPA:1$rsp.example.com$AAA-111", "1234"],
        [4, "8937204017171234568F", "LPA:1$rsp.example.com$BBB-222", null],
      ],
    );
    assert.deepEqual(
      problems.map((problem) => [problem.line, problem.reason]),
      [
        [5, "duplicate"],
        [6, "iccid"],
      ],
    );
  });

  it("keys an ICCID without TopConnect's trailing F", () => {
    assert.equal(iccidKey(" 8937204017171234567f "), "8937204017171234567");
    assert.equal(iccidKey("8937204017171234567"), "8937204017171234567");
  });
});
