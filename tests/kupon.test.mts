import { test } from "node:test";
import assert from "node:assert/strict";
import { selectKupons } from "../src/lib/kupon.ts";

const leg = (id: string, odd: number, p: number): any => ({ id, home: id, away: "x", league: "L", kickoff: `2026-12-03T1${id.length}:00:00Z`, key: "1x2:1", market: "M", selection: "1", odd, p });

test("2 kupon, farklı maçlar, toplam oran 1.90–2.20, en yüksek birlikte ihtimal", () => {
  const c = [leg("a", 1.4, 0.7), leg("b", 1.45, 0.68), leg("c", 1.38, 0.66), leg("d", 1.5, 0.64), leg("e", 1.3, 0.75), leg("e", 1.6, 0.6)];
  const k = selectKupons(c);
  assert.equal(k.length, 2);
  const ids = k.flatMap((x) => x.legs.map((l) => l.id));
  assert.equal(new Set(ids).size, 4);
  for (const x of k) assert.ok(x.odd >= 1.9 && x.odd <= 2.2, String(x.odd));
  assert.ok(k[0].legs[0].p * k[0].legs[1].p >= k[1].legs[0].p * k[1].legs[1].p);
});

test("şarta uyan ikili yoksa kupon yok", () => {
  assert.equal(selectKupons([leg("a", 1.2, 0.8), leg("b", 1.25, 0.8)]).length, 0);
});
