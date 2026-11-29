import { test } from "node:test";
import assert from "node:assert/strict";
import { searchMatches } from "../src/lib/tgManual.ts";

const mk = (id: string, league: string, h: string, a: string): any => ({ match: { id, league, kickoff: "2099-01-01T18:00:00Z", home: { name: h }, away: { name: a } } });
const list = [mk("1", "Süper Lig", "Beşiktaş", "Galatasaray"), mk("2", "Premier League", "Everton", "Liverpool"), mk("3", "Süper Lig", "Göztepe", "Trabzonspor")];

test("arama: Türkçe harf ve büyük/küçük harf duyarsız", () => {
  assert.deepEqual(searchMatches(list, "besiktas").map((a) => a.match.id), ["1"]);
  assert.deepEqual(searchMatches(list, "GALATASARAY").map((a) => a.match.id), ["1"]);
  assert.deepEqual(searchMatches(list, "süper lig").map((a) => a.match.id), ["1", "3"]);
  assert.deepEqual(searchMatches(list, "premier liverpool").map((a) => a.match.id), ["2"]);
  assert.equal(searchMatches(list, "").length, 0);
});
