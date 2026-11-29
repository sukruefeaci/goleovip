import { test } from "node:test";
import assert from "node:assert/strict";
import { gapDaySummary, oppositeKey } from "../src/lib/tgGap.ts";

test("ters tercih anahtarı", () => {
  assert.equal(oppositeKey("hou:1.5:o"), "hou:1.5:u");
  assert.equal(oppositeKey("cor:9.5:u"), "cor:9.5:o");
  assert.equal(oppositeKey("btts:y"), "btts:n");
  assert.equal(oppositeKey("1x2:1"), "dc:X2");
  assert.equal(oppositeKey("dc:12"), "1x2:X");
  assert.equal(oppositeKey("tg:0-1"), null);
});

test("günlük özet: ters tercih istatistiği", () => {
  const base = { league: "L", home: "A", away: "B", kickoff: "2026-11-29T12:00:00Z", label: "x", fair: 2, gap: 0.02, line: false, at: "" };
  const list: any[] = [
    { ...base, id: "1", key: "ou:2.5:o", odd: 2, won: false, opp: { key: "ou:2.5:u", label: "Alt", odd: 1.8 } },
    { ...base, id: "2", key: "ou:2.5:o", odd: 2, won: true, opp: { key: "ou:2.5:u", label: "Alt", odd: 1.8 } },
    { ...base, id: "3", key: "tg:0-1", odd: 3, won: false },
  ];
  const s = gapDaySummary(list, "2026-11-29");
  assert.equal(s.decided, 3);
  assert.equal(s.opp.decided, 2);
  assert.equal(s.opp.won, 1);
  assert.equal(Math.round(s.opp.profit), -20);
});
