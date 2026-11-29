import { test } from "node:test";
import assert from "node:assert/strict";
import { dropsFor } from "../src/lib/drops.ts";

const a: any = {
  match: { id: "m1", league: "L", kickoff: "2026-12-01T18:00:00Z", home: { name: "A" }, away: { name: "B" }, source: "live", euro: { reference: "x" },
    iddaa: [{ key: "1x2:1", odd: 2.6 }, { key: "1x2:X", odd: 3.3 }, { key: "1x2:2", odd: 2.5 }, { key: "ou:2.5:o", odd: 1.8 }, { key: "ou:2.5:u", odd: 1.95 }] },
  halfShare: { home: 0.45, away: 0.45 },
};

test("Pinnacle 3.00 → 2.40 düşen ev sahibi; iddaa 2.60'ta kaldı → hâlâ yüksek", () => {
  const open: any = { id: "id1", books: {}, h2h: [3.0, 3.4, 2.4], ou: { "2.5": [1.95, 1.9] } };
  const now: any = { id: "id1", books: { h2h: "Pinnacle" }, h2h: [2.4, 3.5, 3.0], ou: { "2.5": [1.93, 1.92] } };
  const r = dropsFor(a, open, now, { "1x2:1": 2.65 });
  assert.equal(r.length, 1);
  assert.equal(r[0].key, "1x2:1");
  assert.ok(Math.abs(r[0].drop - 0.2) < 1e-9);
  assert.equal(r[0].iddaaOpen, 2.65);
  assert.equal(r[0].iddaaNow, 2.6);
  assert.ok(r[0].gap! > 0);
});

test("küçük düşüş listelenmez", () => {
  const open: any = { id: "id1", books: {}, h2h: [2.5, 3.4, 2.9] };
  const now: any = { id: "id1", books: {}, h2h: [2.4, 3.5, 3.0] };
  assert.equal(dropsFor(a, open, now).length, 0);
});
