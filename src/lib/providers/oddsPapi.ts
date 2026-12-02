import { getJSON, getStore, setJSON } from "../auth/store";
import type { Analysis } from "../types";
import type { AfFixture, AfOdds, Lines } from "./apiFootball";
import MARKETS from "./oddspapiMarkets.json";
import { nameSimilarity } from "./teamNames";

/**
 * OddsPapi (oddspapi.io, v4): Pinnacle'ın (yurt dışı, düşük marjlı) oranları: 1X2, KG, gol, ilk yarı gol, takım golleri, korner.
 * Aylık / günlük istek bütçesi plana göre (aşağıda: loadPlan).
 *  - Fikstür listesi (önümüzdeki ~47 saat) 12 saatte bir: 1 istek
 *  - Oranlar: sitedeki maçların ligleri, 5'er lig tek istekte (odds-by-tournaments), her lig ~20 saatte bir
 * Anahtar: Vercel'de ODDSPAPI_KEY ortam değişkeni (yoksa hiçbir şey yapılmaz). Anahtar adreste apiKey parametresiyle gider.
 */

const BASE = "https://api.oddspapi.io/v4";
/**
 * Plana göre ayarlar: hesaptaki aylık istek limiti (/v4/account) okunur, bütçe ve yenileme sıklığı ona göre belirlenir.
 *  - Ücretsiz (250/ay): ayda 240, günde 8 istek; fikstür 12 saatte, oranlar 20 saatte bir
 *  - Büyük plan (≥2000/ay, ör. 5000): limitin %96'sı; fikstür 4 saatte, oranlar 6 saatte, maça 6 saatten az kalanlar 2 saatte bir
 */
interface Plan { book: string; limit: number }
let PLAN: Plan = { book: "pinnacle", limit: 250 };
const big = () => PLAN.limit >= 2000;
const MONTH_BUDGET_OF = () => Math.floor(PLAN.limit * 0.96);
const DAY_BUDGET_OF = () => Math.max(8, Math.floor(MONTH_BUDGET_OF() / 31));
const FX_REFRESH_MS_OF = () => (big() ? 4 : 12) * 3600_000;
const ODDS_REFRESH_MS_OF = () => (big() ? 6 : 20) * 3600_000;
const SOON_REFRESH_MS_OF = () => (big() ? 2 : 20) * 3600_000;
const CALLS_PER_RUN_OF = () => (big() ? 4 : 2);
const FX_REFRESH_MS = 12 * 3600_000; // sayfa tetikleyicisi için (en uzun aralık)
/** Tercih sırası: plana göre hangisi açıksa o kullanılır (ücretli planlarda Pinnacle "pinnacle+30" adıyla gelir) */
const BOOK_PREF = ["pinnacle", "pinnacle+30", "betfair-ex", "bet365"];
const BOOK_LABEL: Record<string, string> = { pinnacle: "Pinnacle", "pinnacle+30": "Pinnacle", "betfair-ex": "Betfair Borsası", bet365: "Bet365" };
const PLAN_KEY = "op:plan:v2"; // v2: ücretli plana geçişte eski önbellek kullanılmasın

/** Plan bilgisi: izin verilen en iyi şirket ve aylık istek limiti; /v4/account (kotadan yemez), 6 saatte bir kontrol */
async function loadPlan(): Promise<Plan> {
  const cached = await getJSON<Plan & { at: string }>(PLAN_KEY).catch(() => null);
  if (cached && Date.now() - Date.parse(cached.at) < 6 * 3600_000) return (PLAN = { book: cached.book, limit: cached.limit });
  let plan: Plan = cached ? { book: cached.book, limit: cached.limit } : { book: "pinnacle", limit: 250 };
  try {
    const res = await fetch(`${BASE}/account?apiKey=${encodeURIComponent(opKey()!)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    const j = (await res.json()) as { subscriptions?: { is_active?: boolean; request_limit?: number; bookmakers?: Record<string, unknown> }[] };
    const sub = j.subscriptions?.find((s) => s.is_active) ?? j.subscriptions?.[0];
    const avail = Object.keys(sub?.bookmakers ?? {});
    plan = { book: BOOK_PREF.find((b) => avail.includes(b)) ?? avail[0] ?? "pinnacle", limit: Number(sub?.request_limit) || plan.limit };
  } catch {
    /* hesap okunamazsa son bilinen */
  }
  await setJSON(PLAN_KEY, { ...plan, at: new Date().toISOString() }).catch(() => {});
  return (PLAN = plan);
}

/** Kurulum sayfası için: aylık bütçe ve plan */
export async function opPlan(): Promise<{ book: string; limit: number; monthBudget: number; dayBudget: number }> {
  const c = await getJSON<Plan>(PLAN_KEY).catch(() => null);
  if (c) PLAN = { book: c.book, limit: c.limit };
  return { ...PLAN, monthBudget: MONTH_BUDGET_OF(), dayBudget: DAY_BUDGET_OF() };
}

export const opKey = () => process.env.ODDSPAPI_KEY?.trim() || null;

type MarketMap = Record<string, [string, number, number[]]>;
const MK = MARKETS as unknown as MarketMap;

interface OpFixture extends AfFixture {
  tid: number;
}
interface FxState {
  v: 1;
  at: string;
  fx: Record<string, OpFixture>;
}
interface OddsState {
  v: 1;
  odds: Record<string, AfOdds>;
  tAt: Record<string, string>; // lig → son oran çekimi
}
const FX_KEY = "op:fx";
const ODDS_KEY = "op:odds";
const monthKey = () => `op:req:${new Date().toISOString().slice(0, 7)}`;
const dayKey = () => `op:reqd:${new Date().toISOString().slice(0, 10)}`;

async function opGet<T>(path: string): Promise<T | null> {
  const key = opKey();
  const store = getStore();
  if (!key || !store) return null;
  const m = await store.incr(monthKey(), 40 * 86400).catch(() => MONTH_BUDGET_OF() + 1);
  const d = await store.incr(dayKey(), 2 * 86400).catch(() => DAY_BUDGET_OF() + 1);
  if (m > MONTH_BUDGET_OF() || d > DAY_BUDGET_OF()) return null; // kota korunur
  const sep = path.includes("?") ? "&" : "?";
  // uç nokta hız sınırı (429 RATE_LIMITED): istenen süre kadar bekleyip en çok 3 kez dene
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}${sep}apiKey=${encodeURIComponent(key)}`, { cache: "no-store", signal: AbortSignal.timeout(25000) });
    if (res.ok) return (await res.json()) as T;
    const body = await res.text().catch(() => "");
    if (res.status === 429 && /RATE_LIMITED/.test(body) && attempt < 3) {
      const ms = Number(/"retryMs"\s*:\s*(\d+)/.exec(body)?.[1]) || 0;
      await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(1500, ms + 300)) * (attempt + 1)));
      continue;
    }
    // plan değiştiyse (ör. şirket artık yok): plan bilgisini bir sonraki çalışmada yeniden oku
    if (res.status === 403) await setJSON(PLAN_KEY, null).catch(() => {});
    throw new Error(`OddsPapi ${res.status}: ${body.slice(0, 200)}`);
  }
}

type RawFixture = {
  fixtureId: string;
  tournamentId: number;
  startTime: string;
  participant1Name: string;
  participant2Name: string;
  categoryName?: string;
  tournamentName?: string;
  hasOdds?: boolean;
};
type RawOutcome = { players?: Record<string, { active?: boolean; price?: number }> };
type RawOddsFixture = {
  fixtureId: string;
  bookmakerOdds?: Record<string, { suspended?: boolean; markets?: Record<string, { marketActive?: boolean; outcomes?: Record<string, RawOutcome> }> }>;
};

const priceOf = (o?: RawOutcome) => {
  const p = o?.players?.["0"];
  return p && p.active !== false && typeof p.price === "number" && p.price > 1 ? p.price : null;
};

/** Bir maçın Pinnacle oranlarını sitenin yurt dışı oran biçimine çevir */
export function toAfOdds(fx: RawOddsFixture): AfOdds | null {
  const out: AfOdds = { id: fx.fixtureId as unknown as number, books: {} };
  for (const [book, b] of Object.entries(fx.bookmakerOdds ?? {})) {
    if (b.suspended) continue;
    for (const [mid, m] of Object.entries(b.markets ?? {})) {
      const def = MK[mid];
      if (!def || m.marketActive === false) continue;
      const [kind, line, ids] = def;
      const prices = ids.map((id) => priceOf(m.outcomes?.[String(id)]));
      if (prices.some((p) => p === null)) continue;
      // Kart: Pinnacle'ın "Bookings" pazarı (toplam kart sayısı). Haritadaki "cards" yalnız sarı kart, kullanılmaz.
      if (kind === "bookings") {
        (out.cards ??= {})[line.toFixed(1)] = prices as [number, number];
        out.books.cards = BOOK_LABEL[book] ?? book;
        continue;
      }
      if (kind === "h2h") out.h2h = prices as [number, number, number];
      else if (kind === "btts") out.btts = prices as [number, number];
      else if (kind === "ou" || kind === "ou1h" || kind === "homeGoals" || kind === "awayGoals" || kind === "corners" || kind === "homeCorners" || kind === "awayCorners") {
        const lines: Lines = (out[kind] ??= {});
        lines[line.toFixed(1)] = prices as [number, number];
      } else continue;
      out.books[kind as keyof AfOdds["books"]] = BOOK_LABEL[book] ?? book;
    }
    break; // tek şirket istendi
  }
  return Object.keys(out.books).length ? out : null;
}

async function loadFx(): Promise<FxState | null> {
  return getJSON<FxState>(FX_KEY).catch(() => null);
}

/** Fikstür listesini (gerekirse) yenile */
async function refreshFx(now: number, force = false): Promise<{ st: FxState | null; requests: number }> {
  const st = await loadFx();
  if (st && !force && now - Date.parse(st.at) < FX_REFRESH_MS_OF()) return { st, requests: 0 };
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const raw = await opGet<RawFixture[]>(`/fixtures?sportId=10&statusId=0&from=${iso(now)}&to=${iso(now + 47 * 3600_000)}`);
  if (!raw) return { st, requests: 0 };
  const fx: Record<string, OpFixture> = {};
  for (const r of raw) {
    if (r.hasOdds === false) continue;
    fx[r.fixtureId] = {
      id: r.fixtureId as unknown as number,
      tid: r.tournamentId,
      kickoff: r.startTime,
      league: [r.categoryName, r.tournamentName].filter(Boolean).join(" · "),
      home: r.participant1Name,
      away: r.participant2Name,
    };
  }
  const next: FxState = { v: 1, at: new Date(now).toISOString(), fx };
  await setJSON(FX_KEY, next);
  return { st: next, requests: 1 };
}

/** Sitedeki maça karşılık gelen OddsPapi fikstürü */
function matchFixture(list: OpFixture[], m: { home: string; away: string; kickoff: string }): OpFixture | null {
  const t = Date.parse(m.kickoff);
  let best: { f: OpFixture; s: number } | null = null;
  for (const f of list) {
    if (Math.abs(Date.parse(f.kickoff) - t) > 20 * 60_000) continue;
    const sh = nameSimilarity(f.home, m.home),
      sa = nameSimilarity(f.away, m.away);
    if (sh < 0.5 || sa < 0.5) continue;
    if (!best || sh + sa > best.s) best = { f, s: sh + sa };
  }
  return best?.f ?? null;
}

/**
 * Zamanlayıcıdan çağrılır: fikstürleri ve sitedeki maçların liglerinin oranlarını kademeli çeker.
 * maxCalls: bu çalışmada en çok kaç oran isteği (her biri 5 lig).
 */
/** Admin: tüm ligleri hemen yeniden tara (yenileme aralıklarına bakmadan); günlük/aylık bütçe yine korunur */
export async function forceSyncOddsPapi(analyses: Analysis[], now = Date.now(), deadline?: number) {
  if (!opKey() || !getStore()) return { requests: 0, note: "anahtar yok" };
  await setJSON(PLAN_KEY, null).catch(() => {});
  await loadPlan();
  const odds = await getJSON<OddsState>(ODDS_KEY).catch(() => null);
  if (odds) await setJSON(ODDS_KEY, { ...odds, tAt: {} });
  FORCE_FX = true;
  DEADLINE = deadline ?? 0;
  try {
    return await syncOddsPapi(analyses, now, big() ? 30 : 4);
  } finally {
    FORCE_FX = false;
    DEADLINE = 0;
  }
}
let FORCE_FX = false;
/** Zorla taramada bu ana kadar (ms) istek yapılır; süre dolmadan sonuç kaydedilsin */
let DEADLINE = 0;

const SYNC_LOCK = "op:synclock";
export async function syncOddsPapi(analyses: Analysis[], now = Date.now(), maxCalls?: number) {
  if (!opKey() || !getStore()) return { requests: 0, note: "anahtar yok" };
  // aynı anda iki tarama olmasın (zamanlayıcı + admin): kilit 3 dk; zorla taramada beklenir
  const store = getStore()!;
  for (let w = 0; ; w++) {
    if ((await store.incr(SYNC_LOCK, 180).catch(() => 1)) === 1) break;
    if (!FORCE_FX || w >= 20 || (DEADLINE && Date.now() > DEADLINE - 60_000)) return { requests: 0, note: "başka bir tarama sürüyor, biraz sonra tekrar dene" };
    await new Promise((r) => setTimeout(r, 3000));
  }
  try {
    return await syncLocked(analyses, now, maxCalls);
  } finally {
    await store.reset(SYNC_LOCK).catch(() => {});
  }
}

async function syncLocked(analyses: Analysis[], now: number, maxCalls?: number) {
  await setJSON(LAST_KEY, { at: new Date(now).toISOString(), running: true }).catch(() => {});
  try {
    await loadPlan();
    const r = await syncInner(analyses, now, maxCalls ?? CALLS_PER_RUN_OF());
    await setJSON(LAST_KEY, { at: new Date(now).toISOString(), ok: true, r }).catch(() => {});
    memo = null;
    return r;
  } catch (e) {
    await setJSON(LAST_KEY, { at: new Date(now).toISOString(), ok: false, error: (e as Error).message }).catch(() => {});
    throw e;
  }
}

const LAST_KEY = "op:last";
export type OpLast = { at: string; running?: boolean; ok?: boolean; error?: string; r?: Record<string, unknown> };
export const opLast = () => getJSON<OpLast>(LAST_KEY).catch(() => null);

/** Sayfadan: veri yoksa ya da fikstür eskiyse (son denemeden 3 dk geçtiyse) arka planda senkron */
export async function needsOpSync(now = Date.now()): Promise<boolean> {
  if (!opKey() || !getStore()) return false;
  const [last, fx] = await Promise.all([opLast(), loadFx()]);
  if (last && now - Date.parse(last.at) < 3 * 60_000) return false;
  return !fx || now - Date.parse(fx.at) > FX_REFRESH_MS;
}

async function syncInner(analyses: Analysis[], now: number, maxCalls: number) {
  const { st, requests: r0 } = await refreshFx(now, FORCE_FX);
  let requests = r0;
  if (!st) return { requests, note: "fikstür alınamadı (kota?)" };
  const list = Object.values(st.fx);
  // Sitede olan, başlamamış maçların ligleri: maç sayısına göre
  const count = new Map<number, number>();
  const soonest = new Map<number, number>();
  let matched = 0;
  for (const a of analyses) {
    const t = Date.parse(a.match.kickoff);
    if (t <= now || t > now + 47 * 3600_000) continue;
    const f = matchFixture(list, { home: a.match.home.name, away: a.match.away.name, kickoff: a.match.kickoff });
    if (!f) continue;
    matched++;
    // iddaa'da korner çizgisi olan maçların ligleri önce (açıklar en çok orada çıkar)
    const corners = (a.match.iddaaStat ?? []).some((l) => l.key.startsWith("cor"));
    count.set(f.tid, (count.get(f.tid) ?? 0) + (corners ? 3 : 1));
    soonest.set(f.tid, Math.min(soonest.get(f.tid) ?? Infinity, t));
  }
  const odds: OddsState = (await getJSON<OddsState>(ODDS_KEY).catch(() => null)) ?? { v: 1, odds: {}, tAt: {} };
  const due = [...count.entries()]
    .filter(([tid]) => {
      if (!odds.tAt[tid]) return true;
      // maça 6 saatten az kalan ligler daha sık yenilenir (büyük planda)
      const lim = (soonest.get(tid) ?? Infinity) - now < 6 * 3600_000 ? SOON_REFRESH_MS_OF() : ODDS_REFRESH_MS_OF();
      return now - Date.parse(odds.tAt[tid]) > lim;
    })
    // önce hiç çekilmemiş ligler, sonra maçı en yakın olanlar, sonra maç sayısı
    .sort((x, y) => Number(!!odds.tAt[x[0]]) - Number(!!odds.tAt[y[0]]) || (soonest.get(x[0]) ?? 0) - (soonest.get(y[0]) ?? 0) || y[1] - x[1])
    .map(([tid]) => tid);
  let fetched = 0,
    scanned = 0;
  const book = PLAN.book;
  for (let i = 0; i < maxCalls && due.length; i++) {
    if (DEADLINE && Date.now() > DEADLINE) break; // süre doldu: kalan ligler bir sonraki taramada
    const batch = due.splice(0, 5);
    if (i > 0) await new Promise((r) => setTimeout(r, 1400)); // uç nokta sınırı: 1 sn
    let raw: RawOddsFixture[] | RawOddsFixture | null;
    try {
      raw = await opGet<RawOddsFixture[] | RawOddsFixture>(`/odds-by-tournaments?tournamentIds=${batch.join(",")}&bookmaker=${encodeURIComponent(book)}`);
    } catch (e) {
      if (/REQUEST_LIMIT_EXCEEDED|403/.test((e as Error).message)) throw e;
      continue; // bu grup atlanır, tarama sürer
    }
    if (!raw) break;
    requests++;
    for (const fx of Array.isArray(raw) ? raw : [raw]) {
      const o = toAfOdds(fx);
      if (o) {
        odds.odds[fx.fixtureId] = o;
        fetched++;
      }
    }
    for (const tid of batch) odds.tAt[tid] = new Date(now).toISOString();
    scanned += batch.length;
  }
  // başlamış maçların oranlarını at (kayıt küçük kalsın)
  for (const id of Object.keys(odds.odds)) {
    const f = st.fx[id];
    if (!f || Date.parse(f.kickoff) < now - 3 * 3600_000) delete odds.odds[id];
  }
  await setJSON(ODDS_KEY, odds);
  return { requests, fixtures: list.length, matched, leagues: count.size, scanned, waiting: due.length, withOdds: Object.keys(odds.odds).length, fetched };
}

let memo: { at: number; data: { v: 1; fx: Record<string, AfFixture>; odds: Record<string, AfOdds>; page: number; total: number } | null } | null = null;

/** Oran açığı sayfası için: API-Football gün kaydıyla aynı biçimde (findAfOdds ile kullanılır) */
export async function loadOpDay() {
  if (memo && Date.now() - memo.at < 5 * 60_000) return memo.data;
  let data = null;
  if (opKey() && getStore()) {
    const [fx, odds] = await Promise.all([loadFx(), getJSON<OddsState>(ODDS_KEY).catch(() => null)]);
    if (fx && odds) data = { v: 1 as const, fx: fx.fx as Record<string, AfFixture>, odds: odds.odds, page: 0, total: 0 };
  }
  memo = { at: Date.now(), data };
  return data;
}

/** Bu ay ve bugün yapılan istek sayısı */
export async function opUsage(): Promise<{ month: number; day: number }> {
  const s = getStore();
  if (!s) return { month: 0, day: 0 };
  const [m, d] = await Promise.all([s.get(monthKey()).catch(() => 0), s.get(dayKey()).catch(() => 0)]);
  return { month: Number(m) || 0, day: Number(d) || 0 };
}

/* ------------------------------------------------------------ açılış oranları (geçmiş oranlar, kotadan yemez) */

type HistPrice = { createdAt?: string; price?: number };
type HistResp = { bookmakers?: Record<string, { markets?: Record<string, { outcomes?: Record<string, { players?: Record<string, HistPrice[]> }> }> }> };
const openKey = (fid: string) => `op:open2:${fid}`; // v2: kart (Bookings) dahil
const HIST_LOCK = "op:histlock";

/**
 * Bir OddsPapi maçının Pinnacle açılış oranları: her seçeneğin ilk fiyatı. Sonuç önbellekte tutulur.
 * /v4/historical-odds kotadan yemez ama iki istek arası en az 5 sn olmalı (çağıran bekletir).
 */
export async function openingOdds(fixtureId: string): Promise<{ odds: AfOdds; at: string } | null> {
  const cached = await getJSON<{ odds: AfOdds | null; at: string }>(openKey(fixtureId)).catch(() => null);
  if (cached) return cached.odds ? { odds: cached.odds, at: cached.at } : null;
  const key = opKey();
  if (!key || !getStore()) return null;
  const plan = await loadPlan();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}/historical-odds?fixtureId=${encodeURIComponent(fixtureId)}&bookmakers=${encodeURIComponent(plan.book)}&apiKey=${encodeURIComponent(key)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(25000),
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 5500));
      continue;
    }
    if (!res.ok) return null;
    const j = (await res.json()) as HistResp;
    const book = Object.keys(j.bookmakers ?? {})[0];
    const mk = j.bookmakers?.[book]?.markets ?? {};
    let first = "";
    const markets: Record<string, { outcomes: Record<string, RawOutcome> }> = {};
    for (const [mid, m] of Object.entries(mk)) {
      const outs: Record<string, RawOutcome> = {};
      for (const [oid, o] of Object.entries(m.outcomes ?? {})) {
        const hist = (o.players?.["0"] ?? []).filter((x) => typeof x.price === "number" && x.price > 1 && x.createdAt);
        if (!hist.length) continue;
        const open = hist.reduce((a, b) => (a.createdAt! < b.createdAt! ? a : b));
        outs[oid] = { players: { "0": { active: true, price: open.price } } };
        if (!first || open.createdAt! < first) first = open.createdAt!;
      }
      if (Object.keys(outs).length) markets[mid] = { outcomes: outs };
    }
    const odds = book ? toAfOdds({ fixtureId, bookmakerOdds: { [book]: { markets } } }) : null;
    await setJSON(openKey(fixtureId), { odds, at: first || new Date().toISOString() }).catch(() => {});
    return odds ? { odds, at: first } : null;
  }
  return null;
}

/** Önbellekteki açılış oranları: undefined = hiç çekilmedi, null = çekildi ama yok */
export async function openingOddsCached(fixtureId: string): Promise<{ odds: AfOdds; at: string } | null | undefined> {
  const c = await getJSON<{ odds: AfOdds | null; at: string }>(openKey(fixtureId)).catch(() => null);
  if (!c) return undefined;
  return c.odds ? { odds: c.odds, at: c.at } : null;
}

/** Aynı anda tek geçmiş oran çekimi (5 sn kuralı): kilit alındıysa true */
export async function takeHistLock(seconds = 90): Promise<boolean> {
  return ((await getStore()?.incr(HIST_LOCK, seconds).catch(() => 2)) ?? 2) === 1;
}
export async function releaseHistLock() {
  await getStore()?.reset(HIST_LOCK).catch(() => {});
}
