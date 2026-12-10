import type { Analysis } from "./types";
import type { HistMatch } from "./history";
import { analyzeOdds, type OddsAnalysis } from "./oddsAnalysis";

/**
 * Benzer oranlı maçlar: bir maçın iddaa oranlarına (marjsız) en yakın geçmiş maçlar ve sonuçları.
 * "Uyum": benzer maçlarda en sık tekrarlanan sonucun oranı (en az 20 örnek, iddaa oranı ≥ 1.40 olan tercihler).
 */
const KEYS = ["1x2:1", "1x2:X", "1x2:2", "ou:2.5:o", "ou:2.5:u", "btts:y", "btts:n", "htft:1/1", "htft:2/2"];
export const BENZER_MIN_N = 20;
const MIN_ODD = 1.4;

export type BenzerBest = OddsAnalysis["stats"][number];
export interface Benzer {
  oa: OddsAnalysis;
  best: BenzerBest | null;
}

export function benzerOf(a: Analysis, hist: HistMatch[]): Benzer {
  const oa = analyzeOdds(a, hist, "normal");
  const best = oa.stats.filter((s) => KEYS.includes(s.key) && s.n >= BENZER_MIN_N && (s.odd ?? 0) >= MIN_ODD).sort((x, y) => y.rate - x.rate)[0] ?? null;
  return { oa, best };
}

const res = (d: number) => (d > 0 ? "1" : d === 0 ? "X" : "2");
export function rowOf(m: HistMatch) {
  const ht = m.hht !== undefined && m.aht !== undefined ? `${m.hht}-${m.aht}` : "–";
  const htr = m.hht !== undefined && m.aht !== undefined ? res(m.hht - m.aht) : null;
  const ftr = res(m.hg - m.ag);
  return { ht, ft: `${m.hg}-${m.ag}`, win: ftr, goals: m.hg + m.ag, htft: htr ? `${htr}/${ftr}` : "–", turn: htr !== null && htr !== "X" && ftr !== "X" && htr !== ftr };
}
