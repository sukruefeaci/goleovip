import { test } from "node:test";
import assert from "node:assert/strict";
import { foreignMain, iddaaMain, openLineGapsFor } from "../src/lib/openLineGap.ts";

test("ana çizgi: alt/üst en dengeli çizgi", () => {
  const m = iddaaMain({ "cor:9.5:o": 1.55, "cor:9.5:u": 2.25, "cor:10.5:o": 1.85, "cor:10.5:u": 1.85, "cor:11.5:o": 2.3, "cor:11.5:u": 1.5 }, "cor");
  assert.equal(m?.line, 10.5);
  assert.equal(foreignMain({ "11.5": [1.7, 2.15], "12.5": [1.95, 1.9], "13.5": [2.4, 1.58] })?.line, 12.5);
});

test("iddaa 10.5, Pinnacle 12.5 açtı → 10.5 Üst açılış çizgi açığı", () => {
  const a: any = {
    match: { id: "m1", league: "L", kickoff: "2026-12-01T18:00:00Z", home: { name: "A" }, away: { name: "B" }, iddaa: [], source: "live", euro: { reference: "x" } },
    halfShare: { home: 0.45, away: 0.45 },
  };
  const io = { "cor:10.5:o": 1.85, "cor:10.5:u": 1.85 };
  const af: any = { id: "id1", books: { corners: "Pinnacle" }, h2h: [2.1, 3.4, 3.5], ou: { "2.5": [1.9, 1.95] }, corners: { "11.5": [1.62, 2.3], "12.5": [1.93, 1.92], "13.5": [2.35, 1.6] } };
  const g = openLineGapsFor(a, io, af);
  assert.equal(g.length, 1);
  assert.equal(g[0].key, "cor:10.5:o");
  assert.equal(g[0].side, "Üst");
  assert.equal(g[0].diff, 2);
  assert.ok(g[0].pForeign > 0.6 && g[0].gap > 0.1);
});

test("aynı ana çizgi → açık yok", () => {
  const a: any = { match: { id: "m1", league: "L", kickoff: "x", home: { name: "A" }, away: { name: "B" }, iddaa: [], source: "live", euro: { reference: "x" } }, halfShare: { home: 0.45, away: 0.45 } };
  const af: any = { id: "id1", books: {}, corners: { "10.5": [1.93, 1.92] } };
  assert.equal(openLineGapsFor(a, { "cor:10.5:o": 1.85, "cor:10.5:u": 1.85 }, af).length, 0);
});

test("1 çizgi fark ama oran eksi → açık sayılmaz", () => {
  const a: any = { match: { id: "m1", league: "L", kickoff: "x", home: { name: "A" }, away: { name: "B" }, iddaa: [], source: "live", euro: { reference: "x" } }, halfShare: { home: 0.45, away: 0.45 } };
  const af: any = { id: "id1", books: {}, ou: { "2.5": [1.8, 2.05], "3.5": [2.9, 1.42] } };
  assert.equal(openLineGapsFor(a, { "ou:3.5:o": 2.55, "ou:3.5:u": 1.42 }, af).length, 0);
});

import { parseIddaaDetail } from "../src/lib/providers/iddaaDetail.ts";
import { toAfOdds } from "../src/lib/providers/oddsPapi.ts";

test("iddaa detayı: kart ve takım korneri çizgileri", () => {
  const l = parseIddaaDetail({
    data: {
      m: [
        { st: 658, sov: "4.5", o: [{ n: "Alt", odd: 1.71 }, { n: "Üst", odd: 1.66 }] },
        { st: 822, sov: "4.5", o: [{ n: "Alt", odd: 1.53 }, { n: "Üst", odd: 1.86 }] },
        { st: 823, sov: "5.5", o: [{ n: "Alt", odd: 1.8 }, { n: "Üst", odd: 1.58 }] },
        { st: 48, sov: "12.5", o: [{ n: "Alt", odd: 1.17 }, { n: "Üst", odd: 2.94 }] },
        { st: 49, sov: "4.5", o: [{ n: "Alt", odd: 1.81 }, { n: "Üst", odd: 1.57 }] },
        { st: 658, sov: "4", o: [{ n: "Alt", odd: 1.5 }, { n: "Üst", odd: 2.5 }] },
      ],
    },
  });
  assert.deepEqual(l.map((x) => x.key).sort(), ["acor:5.5:o", "acor:5.5:u", "card:4.5:o", "card:4.5:u", "cor:12.5:o", "cor:12.5:u", "hcor:4.5:o", "hcor:4.5:u"]);
});

test("Pinnacle Bookings → toplam kart", () => {
  const o = toAfOdds({ fixtureId: "id1", bookmakerOdds: { "pinnacle+30": { markets: { "10930": { outcomes: { "10930": { players: { "0": { price: 1.877 } } }, "10931": { players: { "0": { price: 1.943 } } } } } } } } } as never);
  assert.deepEqual(o?.cards, { "4.5": [1.877, 1.943] });
});
