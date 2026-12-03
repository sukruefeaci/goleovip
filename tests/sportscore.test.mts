import { test } from "node:test";
import assert from "node:assert/strict";
import { slugCandidates } from "../src/lib/providers/sportscore.ts";

test("SportScore takım adı adayları", () => {
  const e = slugCandidates("Erzurumspor FK");
  assert.equal(e[0], "erzurumspor-fk");
  assert.ok(e.includes("erzurumspor"));
  assert.ok(slugCandidates("Fenerbahçe").includes("fenerbahce"));
  assert.ok(slugCandidates("Hoffenheim").includes("tsg-hoffenheim"));
  assert.ok(slugCandidates("Augsburg").includes("fc-augsburg"));
  assert.ok(slugCandidates("İstanbul Başakşehir").includes("istanbul-basaksehir"));
  assert.ok(slugCandidates("Augsburg").length <= 9);
});
