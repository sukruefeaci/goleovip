import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { describe } from "./markets";
import { gapsFor } from "./oddsGap";
import { loadIddaaOpen } from "./openOdds";
import type { AfOdds, Lines } from "./providers/apiFootball";
import {
  loadOpDay,
  openingOdds,
  openingOddsCached,
  releaseHistLock,
  takeHistLock,
} from "./providers/oddsPapi";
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
  /** Pazar türü (Sonuç, Gol, İlk Yarı, Korner, Kart) */
  cat?: string;
  /** OddsPapi turnuva numarası ve "ülke · lig" adı (alt lig ayrımı için) */
  tid?: number;
  comp?: string;
}

/** Bilinen üst ligler ve kupalar (OddsPapi turnuva numarası). Bunların dışı "alt lig" sayılır. */
export const TOP_TIDS = new Set([
  17,
  18, // İngiltere Premier League, Championship
  8,
  54, // İspanya LaLiga, LaLiga 2
  23,
  53, // İtalya Serie A, Serie B
  35,
  44, // Almanya Bundesliga, 2. Bundesliga
  34, // Fransa Ligue 1
  52, // Türkiye Süper Lig
  37,
  238,
  38,
  36,
  45,
  185,
  215, // Hollanda, Portekiz, Belçika, İskoçya, Avusturya, Yunanistan, İsviçre üst ligleri
  325,
  155, // Brezilya Serie A, Arjantin LPF
  7,
  679,
  17015, // Şampiyonlar Ligi, Avrupa Ligi, Konferans Ligi
]);
export const isLowerLeague = (r: DropRow) =>
  r.tid !== undefined && !TOP_TIDS.has(r.tid);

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
/** Korner ve kartta fiyatlar daha az oynar: daha düşük eşik */
export const DROP_MIN_STAT = 0.07;
const STAT_FAM = /^(cor|hcor|acor|card):/;

/** Yurt dışı pazarı → iddaa anahtarları ve fiyatlar */
function pairsOf(o: AfOdds): [string, number][] {
  const out: [string, number][] = [];
  if (o.h2h)
    (["1", "X", "2"] as const).forEach((s, i) =>
      out.push([`1x2:${s}`, o.h2h![i]]),
    );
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
    for (const [L, [ov, un]] of Object.entries(
      (o[af] as Lines | undefined) ?? {},
    ))
      out.push([`${p}:${Number(L)}:o`, ov], [`${p}:${Number(L)}:u`, un]);
  return out;
}

/** Bir maçın düşen oranları (saf hesap) */
export function dropsFor(
  a: Analysis,
  open: AfOdds,
  now: AfOdds,
  iddaaOpen?: Record<string, number>,
): Omit<DropRow, "pinAt">[] {
  const m = a.match;
  const cur = new Map(pairsOf(now));
  const iddaa = new Map(
    [...m.iddaa, ...(m.iddaaStat ?? [])].map((l) => [l.key, l.odd]),
  );
  const rows = new Map((gapsFor(a, now)?.rows ?? []).map((r) => [r.key, r]));
  const out: Omit<DropRow, "pinAt">[] = [];
  for (const [key, po] of pairsOf(open)) {
    const pn = cur.get(key);
    if (!pn || !(po > 1) || pn >= po) continue;
    const drop = 1 - pn / po;
    // çok düşük oranlarda (1.10 → 1.05) yüzde anlamsız; açılışı 1.40 altı olanlar atlanır
    if (
      drop < (STAT_FAM.test(key) ? DROP_MIN_STAT : DROP_MIN) ||
      po < 1.4 ||
      po > 15
    )
      continue;
    let def;
    try {
      def = describe(key, m.home.name, m.away.name);
    } catch {
      continue;
    }
    const r = rows.get(key);
    out.push({
      id: m.id,
      home: m.home.name,
      away: m.away.name,
      league: m.league,
      kickoff: m.kickoff,
      key,
      market: def.market,
      selection: def.selection,
      pinOpen: po,
      pinNow: pn,
      drop,
      iddaaOpen: iddaaOpen?.[key],
      iddaaNow: iddaa.get(key),
      fair: r?.fairOdd,
      gap: r?.gap,
      cat: def.category,
    });
  }
  return out;
}

/** Yaklaşan maçları tarar, anlık görüntüyü kaydeder. Açılış oranı önbellekte yoksa çalışma başına birkaç maçınki çekilir (kotadan yemez). */
export async function scanDrops(
  analyses: Analysis[],
  now = Date.now(),
): Promise<{ dusen: number; mac: number; acilisi_olan: number }> {
  if (!getStore()) return { dusen: 0, mac: 0, acilisi_olan: 0 };
  const afFor = await foreignOddsLookup(now);
  const opDay = await loadOpDay().catch(() => null);
  const soon = analyses.filter((a) => {
    const t = Date.parse(a.match.kickoff);
    return t > now && t <= now + 48 * 3600_000;
  });
  const opens = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
  const rows: DropRow[] = [];
  let total = 0,
    covered = 0,
    calls = 0,
    locked = false;
  const MAX_OPEN = 7;
  // en yakın maçlar önce (açılışı eksik olanlar öncelikli çekilsin)
  soon.sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff));
  try {
    for (const a of soon) {
      const af = afFor(a);
      const fid = af && String(af.id).startsWith("id") ? String(af.id) : null;
      if (!af || !fid) continue;
      total++;
      let pin = await openingOddsCached(fid);
      // açılışı hiç çekilmemiş maçlar: çalışma başına en çok MAX_OPEN maç (geçmiş oranlar kotadan yemez, 5 sn kuralı)
      if (pin === undefined && calls < MAX_OPEN) {
        if (!locked) locked = await takeHistLock();
        if (!locked)
          calls = MAX_OPEN; // başka tarama geçmiş oran çekiyor: bu tur atla
        else {
          if (calls > 0) await new Promise((r) => setTimeout(r, 5200));
          calls++;
          pin = await openingOdds(fid).catch(() => null);
        }
      }
      if (!pin) continue;
      covered++;
      const d = trDate(Date.parse(a.match.kickoff));
      if (!opens.has(d)) opens.set(d, await loadIddaaOpen(d));
      const fx = opDay?.fx[fid] as
        | { tid?: number; league?: string }
        | undefined;
      for (const r of dropsFor(a, pin.odds, af, opens.get(d)?.[a.match.id]?.l))
        rows.push({ ...r, pinAt: pin.at, tid: fx?.tid, comp: fx?.league });
    }
  } finally {
    if (locked) await releaseHistLock();
  }
  rows.sort((x, y) => y.drop - x.drop);
  await setJSON(DROP_KEY, {
    at: new Date(now).toISOString(),
    rows: rows.slice(0, 800),
    covered,
    total,
  } satisfies DropSnap);
  return { dusen: rows.length, mac: total, acilisi_olan: covered };
}

export const loadDrops = async () =>
  getJSON<DropSnap>(DROP_KEY).catch(() => null);

/** iddaa hâlâ eski (yüksek) oranda mı: iddaa oranı Pinnacle'ın şimdiki adil oranından yüksek */
export const iddaaStillHigh = (r: DropRow) => r.gap !== undefined && r.gap >= 0;
