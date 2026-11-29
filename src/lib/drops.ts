import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { describe } from "./markets";
import { gapsFor } from "./oddsGap";
import { loadIddaaOpen } from "./openOdds";
import type { AfOdds, Lines } from "./providers/apiFootball";
import { openingOddsCached } from "./providers/oddsPapi";
import { trDate } from "./tracking";
import type { Analysis } from "./types";

/**
 * Düşen oranlar: Pinnacle'da açılıştan bu yana fiyatı belirgin düşen seçenekler (bilgili para / haber işareti)
 * ve iddaa'nın aynı seçenekte hâlâ yüksek oran verip vermediği.
 */

export interface DropRow {
  id: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  key: string;
  market: string;
  selection: string;
  /** Pinnacle açılış ve şimdiki oran; drop = 1 − şimdi / açılış */
  pinOpen: number;
  pinNow: number;
  pinAt: string;
  drop: number;
  /** iddaa açılış (sistemin ilk gördüğü) ve şimdiki oran */
  iddaaOpen?: number;
  iddaaNow?: number;
  /** Pinnacle şimdiki marjsız adil oranı ve iddaa'nın buna göre açığı */
  fair?: number;
  gap?: number;
}

export interface DropSnap {
  at: string;
  rows: DropRow[];
  /** açılış oranı bilinen maç sayısı / yurt dışı oranı olan maç sayısı */
  covered: number;
  total: number;
}

export const DROP_KEY = "drop:snap:v1";
/** Bu oranda düşüş ve üstü listelenir (ör. 3.00 → 2.70 = %10) */
export const DROP_MIN = 0.1;

/** Yurt dışı pazarı → iddaa anahtarları ve fiyatlar */
function pairsOf(o: AfOdds): [string, number][] {
  const out: [string, number][] = [];
  if (o.h2h) (["1", "X", "2"] as const).forEach((s, i) => out.push([`1x2:${s}`, o.h2h![i]]));
  if (o.btts) out.push(["btts:y", o.btts[0]], ["btts:n", o.btts[1]]);
  const fam: [keyof AfOdds, string][] = [
    ["ou", "ou"],
    ["ou1h", "htou"],
    ["homeGoals", "hou"],
    ["awayGoals", "aou"],
    ["corners", "cor"],
    ["homeCorners", "hcor"],
    ["awayCorners", "acor"],
    ["cards", "card"],
  ];
  for (const [af, p] of fam)
    for (const [L, [ov, un]] of Object.entries((o[af] as Lines | undefined) ?? {})) out.push([`${p}:${Number(L)}:o`, ov], [`${p}:${Number(L)}:u`, un]);
  return out;
}

/** Bir maçın düşen oranları (saf hesap) */
export function dropsFor(a: Analysis, open: AfOdds, now: AfOdds, iddaaOpen?: Record<string, number>): Omit<DropRow, "pinAt">[] {
  const m = a.match;
  const cur = new Map(pairsOf(now));
  const iddaa = new Map([...m.iddaa, ...(m.iddaaStat ?? [])].map((l) => [l.key, l.odd]));
  const rows = new Map((gapsFor(a, now)?.rows ?? []).map((r) => [r.key, r]));
  const out: Omit<DropRow, "pinAt">[] = [];
  for (const [key, po] of pairsOf(open)) {
    const pn = cur.get(key);
    if (!pn || !(po > 1) || pn >= po) continue;
    const drop = 1 - pn / po;
    // çok düşük oranlarda (1.10 → 1.05) yüzde anlamsız; açılışı 1.40 altı olanlar atlanır
    if (drop < DROP_MIN || po < 1.4 || po > 15) continue;
    let def;
    try {
      def = describe(key, m.home.name, m.away.name);
    } catch {
      continue;
    }
    const r = rows.get(key);
    out.push({
      id: m.id, home: m.home.name, away: m.away.name, league: m.league, kickoff: m.kickoff, key, market: def.market, selection: def.selection,
      pinOpen: po, pinNow: pn, drop, iddaaOpen: iddaaOpen?.[key], iddaaNow: iddaa.get(key), fair: r?.fairOdd, gap: r?.gap,
    });
  }
  return out;
}

/** Yaklaşan maçları tarar, anlık görüntüyü kaydeder. Açılış oranları açılış çizgi taramasının önbelleğinden (ek istek yok). */
export async function scanDrops(analyses: Analysis[], now = Date.now()): Promise<{ dusen: number; mac: number; acilisi_olan: number }> {
  if (!getStore()) return { dusen: 0, mac: 0, acilisi_olan: 0 };
  const afFor = await foreignOddsLookup(now);
  const soon = analyses.filter((a) => {
    const t = Date.parse(a.match.kickoff);
    return t > now && t <= now + 48 * 3600_000;
  });
  const opens = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
  const rows: DropRow[] = [];
  let total = 0,
    covered = 0;
  for (const a of soon) {
    const af = afFor(a);
    const fid = af && String(af.id).startsWith("id") ? String(af.id) : null;
    if (!af || !fid) continue;
    total++;
    const pin = await openingOddsCached(fid);
    if (!pin) continue;
    covered++;
    const d = trDate(Date.parse(a.match.kickoff));
    if (!opens.has(d)) opens.set(d, await loadIddaaOpen(d));
    for (const r of dropsFor(a, pin.odds, af, opens.get(d)?.[a.match.id]?.l)) rows.push({ ...r, pinAt: pin.at });
  }
  rows.sort((x, y) => y.drop - x.drop);
  await setJSON(DROP_KEY, { at: new Date(now).toISOString(), rows: rows.slice(0, 400), covered, total } satisfies DropSnap);
  return { dusen: rows.length, mac: total, acilisi_olan: covered };
}

export const loadDrops = async () => getJSON<DropSnap>(DROP_KEY).catch(() => null);

/** iddaa hâlâ eski (yüksek) oranda mı: iddaa oranı Pinnacle'ın şimdiki adil oranından yüksek */
export const iddaaStillHigh = (r: DropRow) => r.gap !== undefined && r.gap >= 0;
