import type { Analysis, BetRow, Category, SecondHalfStats } from "./types";
import { describe } from "./markets";
import { getJSON, getStore, setJSON } from "./auth/store";
import { cachedFetch } from "./providers/cache";
import { nameSimilarity } from "./providers/teamNames";
import { ssResult } from "./providers/sportscore";
import { dayPnl, macItems, oranItems, savePnl } from "./pnl";

/**
 * Tahmin kaydı ve kendini geliştirme.
 *
 * 1) Her maçın ana tercihi başlamadan önce kaydedilir (snap:YYYY-MM-DD, Türkiye günü).
 * 2) Maç bitince sonuç FotMob'dan alınır, tercih tuttu/tutmadı işaretlenir.
 * 3) Tercih türü (Sonuç, Gol, İlk Yarı, İY/MS) başına "beklenen isabet" ile "gerçek isabet" biriktirilir
 *    (learn:v1). Model olasılıkları bu orana göre hafifçe düzeltilir; az veriyle düzeltme küçük kalır.
 */

export const TRACK_CATEGORIES: Category[] = ["Sonuç", "Gol", "İlk Yarı", "İY/MS"];
const MIN = 60_000;
const TR = 3 * 3600_000;

export const trDate = (ms: number) => new Date(ms + TR).toISOString().slice(0, 10);

export interface SnapPick {
  key: string;
  category: Category;
  market: string;
  selection: string;
  odd: number;
  prob: number;
  confidence: number;
  raw?: number; // modelin ham olasılığı (tür öğrenmesi bunun üzerinden)
  preBand?: number; // aralık düzeltmesinden önceki olasılık (kalibrasyon öğrenmesi bunun üzerinden)
}

export interface SnapResult {
  hg: number;
  ag: number;
  hht?: number;
  aht?: number;
  /** Maç istatistikleri (FotMob): korner ve kart (sarı + kırmızı) */
  hc?: number;
  ac?: number;
  cards?: number;
  fmId?: number;
  /** FotMob'a erişilemediğinde sonucun alındığı SportScore maç kimliği */
  ssId?: string;
  pickWon: boolean | null;
  oddsWon?: boolean | null; // Oran analizi tercihi tuttu mu
  settledAt: string;
}

/** Canlı model için maç öncesi bilgiler */
export interface LivePrior {
  lh: number; // maç öncesi gol beklentisi (ev)
  la: number;
  shareH: number; // ilk yarıya düşen gol payı
  shareA: number;
  homeSH?: SecondHalfStats; // ikinci yarı tepkisi
  awaySH?: SecondHalfStats;
  source: "market" | "elo";
}

export const priorOf = (a: Analysis): LivePrior => ({
  lh: a.lambda.home,
  la: a.lambda.away,
  shareH: a.halfShare.home,
  shareA: a.halfShare.away,
  homeSH: a.match.home.secondHalf,
  awaySH: a.match.away.secondHalf,
  source: a.match.source === "elo" || a.match.source === "iddaa" ? "elo" : "market",
});

export interface SnapEntry {
  id: string;
  kickoff: string;
  league: string;
  home: string;
  away: string;
  fotmobId?: number;
  pick: SnapPick | null;
  /** Oran analizi sayfasının tercihi (geçmişte aynı oranlı maçlar) */
  oddsPick?: OddsSnapPick | null;
  summary: { over25: number; btts: number; topScore: string; p1x2: [number, number, number]; /** En olası 3 İY/MS sonucu (olasılık sırasıyla) */ htftTop?: string[] };
  prior?: LivePrior;
  result?: SnapResult;
}

export interface OddsSnapPick {
  key: string;
  market: string;
  selection: string;
  odd: number;
  rate: number; // geçmişte tutma oranı
  n: number;
  confidence?: number; // Oran analizi sisteminin güveni
}

type Snap = Record<string, SnapEntry>;
const snapKey = (date: string) => `snap:${date}`;

// ---------------------------------------------------------------- ana tercih

/** Ana tercih için en düşük oran */
export const MAIN_MIN_ODD = 1.5;

/**
 * Maçlar sayfasındaki tek tercih: oranı ≥ 1.50 olan seçenekler içinde kazanma olasılığı en yüksek olan
 * (eşitlikte beklenen dönüşü yüksek olan). Korner/kart hariç.
 */
export function mainPick(a: Analysis): BetRow | null {
  const pool = a.rows.filter((r) => TRACK_CATEGORIES.includes(r.category) && r.odd >= MAIN_MIN_ODD);
  return [...pool].sort((x, y) => y.prob - x.prob || y.ev - x.ev)[0] ?? null;
}

function toEntry(a: Analysis): SnapEntry {
  const p = mainPick(a);
  return {
    id: a.match.id,
    kickoff: a.match.kickoff,
    league: a.match.league,
    home: a.match.home.name,
    away: a.match.away.name,
    fotmobId: a.match.fotmob?.matchId,
    pick: p && {
      key: p.key,
      category: p.category,
      market: p.market,
      selection: p.selection,
      odd: p.odd,
      prob: p.prob,
      confidence: p.confidence,
      raw: p.probModel,
      preBand: p.probPreBand,
    },
    prior: priorOf(a),
    summary: {
      over25: a.summary.over25,
      btts: a.summary.btts,
      topScore: a.summary.topScores[0]?.score ?? "",
      p1x2: a.model1x2,
      htftTop: [...(a.htft ?? [])].sort((x, y) => y.prob - x.prob).slice(0, 3).map((h) => h.outcome),
    },
  };
}

// ---------------------------------------------------------------- kayıt

const lastWritten = new Map<string, string>();
const RECORD_AHEAD_MS = 36 * 60 * MIN;

/** Başlamamış maçların güncel tercihini günlük kayda yazar (değişmediyse yazmaz) */
export async function recordSnapshots(analyses: Analysis[], now = Date.now()): Promise<void> {
  if (!getStore()) return;
  const byDate = new Map<string, Analysis[]>();
  for (const a of analyses) {
    const t = new Date(a.match.kickoff).getTime();
    // Yalnız 36 saat içinde başlayacak maçlar (daha uzaktakiler zaten sonra kaydedilir; kayıt boyutu küçük kalır)
    if (t <= now || t > now + RECORD_AHEAD_MS) continue;
    const d = trDate(t);
    byDate.set(d, [...(byDate.get(d) ?? []), a]);
  }
  for (const [date, list] of byDate) {
    const entries = list.map(toEntry);
    const sig = JSON.stringify(entries.map((e) => [e.id, e.pick?.key, e.pick?.odd, e.fotmobId]));
    if (lastWritten.get(date) === sig) continue;
    const snap = (await getJSON<Snap>(snapKey(date))) ?? {};
    for (const e of entries) {
      const old = snap[e.id];
      if (old?.result) continue; // sonuçlanmışsa dokunma
      if (old && new Date(old.kickoff).getTime() <= now) continue; // başlamışsa dondur
      snap[e.id] = { ...e, fotmobId: e.fotmobId ?? old?.fotmobId, oddsPick: old?.oddsPick };
    }
    await setJSON(snapKey(date), snap);
    lastWritten.set(date, sig);
  }
}

const oddsWritten = new Map<string, string>();

/** Oran analizi sayfasının tercihlerini (başlamamış maçlar) günlük kayda ekler */
export async function recordOddsPicks(rows: { id: string; kickoff: string; pick: OddsSnapPick | null }[], now = Date.now()): Promise<void> {
  if (!getStore()) return;
  const byDate = new Map<string, typeof rows>();
  for (const r of rows) {
    const t = new Date(r.kickoff).getTime();
    if (t <= now || t > now + RECORD_AHEAD_MS || !r.pick) continue;
    const d = trDate(t);
    byDate.set(d, [...(byDate.get(d) ?? []), r]);
  }
  for (const [date, list] of byDate) {
    const sig = JSON.stringify(list.map((r) => [r.id, r.pick?.key, r.pick?.odd, r.pick?.confidence]));
    if (oddsWritten.get(date) === sig) continue;
    const snap = await getJSON<Snap>(snapKey(date));
    if (!snap) continue;
    let changed = false;
    for (const r of list) {
      const e = snap[r.id];
      if (!e || e.result || new Date(e.kickoff).getTime() <= now) continue;
      if (e.oddsPick?.key === r.pick!.key && e.oddsPick?.odd === r.pick!.odd && e.oddsPick?.confidence === r.pick!.confidence) continue;
      e.oddsPick = r.pick;
      changed = true;
    }
    if (changed) await setJSON(snapKey(date), snap);
    oddsWritten.set(date, sig);
  }
}

export async function loadDay(date: string): Promise<SnapEntry[]> {
  const snap = await getJSON<Snap>(snapKey(date));
  return snap ? Object.values(snap).sort((a, b) => a.kickoff.localeCompare(b.kickoff)) : [];
}

export async function findSnapshot(id: string): Promise<SnapEntry | null> {
  const m = id.match(/(\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  const base = Date.parse(`${m[1]}T12:00:00Z`);
  for (const off of [0, 1, -1]) {
    const snap = await getJSON<Snap>(snapKey(new Date(base + off * 86400_000).toISOString().slice(0, 10)));
    if (snap?.[id]) return snap[id];
  }
  return null;
}

// ---------------------------------------------------------------- sonuçlandırma

interface FmResult {
  id: number;
  kickoff: Date;
  home: string;
  away: string;
  finished: boolean;
  hg: number;
  ag: number;
}

export function parseFotmobResults(json: unknown): FmResult[] {
  const out: FmResult[] = [];
  for (const l of (json as { leagues?: { matches?: unknown[] }[] })?.leagues ?? [])
    for (const m of (l.matches ?? []) as {
      id?: number;
      home?: { name?: string; score?: number };
      away?: { name?: string; score?: number };
      status?: { utcTime?: string; finished?: boolean; cancelled?: boolean };
    }[]) {
      if (!m.id || !m.status?.utcTime || !m.home?.name || !m.away?.name || m.status.cancelled) continue;
      out.push({
        id: m.id,
        kickoff: new Date(m.status.utcTime),
        home: m.home.name,
        away: m.away.name,
        finished: !!m.status.finished,
        hg: Number(m.home.score ?? 0),
        ag: Number(m.away.score ?? 0),
      });
    }
  return out;
}

/** matchDetails içinden ilk yarı skoru ("Half" olayı, HT) */
export function parseHalfTime(json: unknown): { hht: number; aht: number } | null {
  const ev = (json as { content?: { matchFacts?: { events?: { events?: { type?: string; halfStrShort?: string; homeScore?: number; awayScore?: number }[] } } } })
    ?.content?.matchFacts?.events?.events;
  const ht = ev?.find((e) => e.type === "Half" && e.halfStrShort === "HT");
  return ht && typeof ht.homeScore === "number" && typeof ht.awayScore === "number" ? { hht: ht.homeScore, aht: ht.awayScore } : null;
}

/** Tercih tuttu mu? (ilk yarı gerektiren pazarda ilk yarı skoru yoksa null) */
/** matchDetails içinden korner ve kart sayıları */
export function parseMatchStats(json: unknown): { hc: number; ac: number; cards: number } | null {
  const periods = (json as { content?: { stats?: { Periods?: { All?: { stats?: { stats?: { title?: string; stats?: unknown[] }[] }[] } } } } })?.content?.stats?.Periods?.All?.stats;
  if (!periods) return null;
  const find = (t: string) => {
    for (const g of periods) for (const x of g.stats ?? []) if (x.title === t && Array.isArray(x.stats)) return x.stats.map((v) => Number(v));
    return null;
  };
  const c = find("Corners"), y = find("Yellow cards"), r = find("Red cards");
  if (!c || c.some((v) => !Number.isFinite(v))) return null;
  const sum = (a: number[] | null) => (a ? a.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) : 0);
  return { hc: c[0], ac: c[1], cards: sum(y) + sum(r) };
}

/** Kayıtta sonuç yoksa FotMob'dan bitmiş maçın skorunu bulur */
export async function fotmobFinalScore(e: { kickoff: string; home: string; away: string; fotmobId?: number }): Promise<SnapResult | null> {
  try {
    const d = ymd(new Date(e.kickoff));
    const f = await cachedFetch(`fotmob-results-${d}.json`, "FotMob sonuçlar", `https://www.fotmob.com/api/data/matches?date=${d}`, 10 * MIN);
    const ko = Date.parse(e.kickoff);
    const m = parseFotmobResults(JSON.parse(f.text)).find(
      (x) => x.id === e.fotmobId || (Math.abs(x.kickoff.getTime() - ko) < 90 * MIN && nameSimilarity(x.home, e.home) >= 0.6 && nameSimilarity(x.away, e.away) >= 0.6),
    );
    if (m && m.finished) return { hg: m.hg, ag: m.ag, pickWon: null, settledAt: new Date().toISOString(), fmId: m.id };
  } catch {
    /* FotMob erişilemedi: SportScore'a bakılır */
  }
  return ssFinal(e);
}

/** Yedek kaynak: SportScore (skor, ilk yarı skoru, kart sayısı; korner yok) */
async function ssFinal(e: { kickoff: string; home: string; away: string }): Promise<SnapResult | null> {
  const r = await ssResult(e).catch(() => null);
  if (!r || !r.finished) return null;
  return { hg: r.hg, ag: r.ag, hht: r.hht, aht: r.aht, cards: r.cards, ssId: r.ssId, pickWon: null, settledAt: new Date().toISOString() };
}

/** Sonuçta istatistik yoksa FotMob'dan tamamlar (korner/kart tercihleri için). Maç bulunamazsa sonucu olduğu gibi döner. */
export async function withMatchStats(e: { kickoff: string; home: string; away: string; fotmobId?: number }, r: SnapResult): Promise<SnapResult> {
  if (typeof r.hc === "number" && r.hht !== undefined) return r;
  let id = r.fmId ?? e.fotmobId;
  try {
    if (!id) {
      const d = ymd(new Date(e.kickoff));
      const f = await cachedFetch(`fotmob-results-${d}.json`, "FotMob sonuçlar", `https://www.fotmob.com/api/data/matches?date=${d}`, 60 * MIN);
      const ko = Date.parse(e.kickoff);
      id = parseFotmobResults(JSON.parse(f.text)).find(
        (x) => Math.abs(x.kickoff.getTime() - ko) < 90 * MIN && nameSimilarity(x.home, e.home) >= 0.6 && nameSimilarity(x.away, e.away) >= 0.6,
      )?.id;
    }
    if (!id) throw new Error("FotMob maçı yok");
    const det = await cachedFetch(`fotmob-details-${id}-final.json`, "FotMob ayrıntı", `https://www.fotmob.com/api/data/matchDetails?matchId=${id}`, 24 * 60 * MIN);
    const j = JSON.parse(det.text);
    const st = parseMatchStats(j);
    const ht = r.hht === undefined ? parseHalfTime(j) : null;
    return { ...r, ...(st ?? {}), ...(ht ?? {}), fmId: id };
  } catch {
    // FotMob erişilemedi: ilk yarı skoru ve kart sayısı SportScore'dan (korner verisi yok)
    if (r.hht !== undefined && typeof r.cards === "number") return r;
    const s = await ssResult(e).catch(() => null);
    if (!s || !s.finished) return r;
    return { ...r, hht: r.hht ?? s.hht, aht: r.aht ?? s.aht, cards: r.cards ?? s.cards, ssId: s.ssId };
  }
}

export function pickWon(key: string, r: { hg: number; ag: number; hht?: number; aht?: number; hc?: number; ac?: number; cards?: number }): boolean | null {
  let def;
  try {
    def = describe(key);
  } catch {
    return null;
  }
  const res = (d: number) => (d > 0 ? "1" : d === 0 ? "X" : "2");
  if (def.kind === "corners_total" || def.kind === "corners_home" || def.kind === "corners_away" || def.kind === "cards") return statWon(def, r);
  if (def.kind === "ft") return def.pred!(r.hg, r.ag);
  if (r.hht === undefined || r.aht === undefined) return null;
  if (def.kind === "ht") return def.pred!(r.hht, r.aht);
  if (def.kind === "htft") return `${res(r.hht - r.aht)}/${res(r.hg - r.ag)}` === def.selection;
  return null;
}

/** Korner / kart tercihleri: istatistik varsa çizgiye göre */
function statWon(def: { kind: string; line?: number; over?: boolean }, r: { hc?: number; ac?: number; cards?: number }): boolean | null {
  const v =
    def.kind === "corners_total" ? (r.hc ?? NaN) + (r.ac ?? NaN) : def.kind === "corners_home" ? r.hc : def.kind === "corners_away" ? r.ac : def.kind === "cards" ? r.cards : undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || typeof def.line !== "number") return null;
  return def.over ? v > def.line : v < def.line;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

/** Günün bitmiş maçlarını sonuçlandırır ve öğrenme istatistiğini günceller. Süre sınırlı, hata olursa sessiz. */
export async function settleDay(date: string, now = Date.now(), budgetMs = 4000): Promise<number> {
  if (!getStore()) return 0;
  const snap = await getJSON<Snap>(snapKey(date));
  if (!snap) return 0;
  const pending = Object.values(snap).filter((e) => !e.result && new Date(e.kickoff).getTime() + 110 * MIN < now);
  if (!pending.length) return 0;
  const deadline = Date.now() + budgetMs;

  const days = [...new Set(pending.map((e) => ymd(new Date(e.kickoff))))];
  const lists = (
    await Promise.all(
      days.map(async (d) => {
        try {
          const f = await cachedFetch(`fotmob-results-${d}.json`, "FotMob sonuçlar", `https://www.fotmob.com/api/data/matches?date=${d}`, 10 * MIN);
          return parseFotmobResults(JSON.parse(f.text));
        } catch {
          return [];
        }
      }),
    )
  ).flat();

  const learn = (await getJSON<Learning>(LEARN_KEY)) ?? {};
  let settled = 0;
  for (const e of pending) {
    if (Date.now() > deadline) break;
    const ko = new Date(e.kickoff).getTime();
    const fm =
      lists.find((x) => x.id === e.fotmobId) ??
      lists.find(
        (x) =>
          Math.abs(x.kickoff.getTime() - ko) < 90 * MIN && nameSimilarity(x.home, e.home) >= 0.6 && nameSimilarity(x.away, e.away) >= 0.6,
      );
    if (!fm || !fm.finished) continue;
    let ht: { hht: number; aht: number } | null = null;
    let st: { hc: number; ac: number; cards: number } | null = null;
    {
      try {
        const det = await cachedFetch(`fotmob-details-${fm.id}-final.json`, "FotMob ayrıntı", `https://www.fotmob.com/api/data/matchDetails?matchId=${fm.id}`, 24 * 60 * MIN);
        const j = JSON.parse(det.text);
        ht = parseHalfTime(j);
        st = parseMatchStats(j);
      } catch {
        ht = null;
      }
    }
    const r = { hg: fm.hg, ag: fm.ag, ...(ht ?? {}), ...(st ?? {}), fmId: fm.id };
    const won = e.pick ? pickWon(e.pick.key, r) : null;
    const oddsWon = e.oddsPick ? pickWon(e.oddsPick.key, r) : undefined;
    e.result = { ...r, pickWon: won, ...(oddsWon !== undefined ? { oddsWon } : {}), settledAt: new Date(now).toISOString() };
    if (e.pick && won !== null) {
      const c = (learn[e.pick.category] ??= { n: 0, hits: 0, pred: 0 });
      c.n++;
      c.hits += won ? 1 : 0;
      c.pred += e.pick.raw ?? e.pick.prob;
    }
    settled++;
  }
  if (settled) {
    // Bu arada başka bir istek kayda yazmış olabilir: en güncel kaydı okuyup yalnız sonuçları üzerine işle
    const latest = (await getJSON<Snap>(snapKey(date))) ?? {};
    for (const e of Object.values(snap)) if (e.result) latest[e.id] = { ...(latest[e.id] ?? e), result: e.result };
    Object.assign(snap, latest);
    await setJSON(snapKey(date), latest);
    await setJSON(LEARN_KEY, learn);
    learnMemo = null;
    const list = Object.values(snap);
    await savePnl(date, { mac: dayPnl(macItems(list)), oran: dayPnl(oranItems(list)) }).catch(() => {});
  }
  return settled;
}

// ---------------------------------------------------------------- öğrenme

export type Learning = Partial<Record<Category, { n: number; hits: number; pred: number }>>;
const LEARN_KEY = "learn:v1";
/** Önsel: düzeltme ancak bu kadar "beklenen isabet" birikince belirginleşir */
const PRIOR = 40;
let learnMemo: { at: number; data: Learning } | null = null;

export async function getLearning(): Promise<Learning> {
  if (learnMemo && Date.now() - learnMemo.at < 10 * MIN) return learnMemo.data;
  const data = (getStore() && (await getJSON<Learning>(LEARN_KEY).catch(() => null))) || {};
  learnMemo = { at: Date.now(), data };
  return data;
}

/** Tercih türü başına düzeltme katsayısı: (gerçek isabet + önsel) / (beklenen isabet + önsel), 0.85–1.15 arası */
export function calibrationFactors(l: Learning): Partial<Record<Category, number>> {
  const out: Partial<Record<Category, number>> = {};
  for (const [cat, v] of Object.entries(l) as [Category, { n: number; hits: number; pred: number }][]) {
    const f = (v.hits + PRIOR) / (v.pred + PRIOR);
    out[cat] = Math.min(1.15, Math.max(0.85, f));
  }
  return out;
}
