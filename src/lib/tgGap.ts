import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { gapsFor, isLineGap, isSuspectGap, lineGapSize, scanGaps, type GapMatch, type GapRow } from "./oddsGap";
import { describe } from "./markets";
import { C, div, isTelegramEnabled, loadFonts, sendPhoto, telegramConfig, telegramSettings } from "./telegram";
import type { Analysis } from "./types";
import type { AfOdds } from "./providers/apiFootball";
import { fotmobFinalScore, loadDay, pickWon, trDate, withMatchStats, type SnapResult } from "./tracking";
import { loadIddaaOpen, recordIddaaOpen } from "./openOdds";
import { openingOdds, releaseHistLock, takeHistLock } from "./providers/oddsPapi";

/**
 * Oran açığı Telegram paylaşımı: iddaa oranı yurt dışının (Pinnacle…) adil oranının üstündeyse
 * "ORAN AÇIĞI YAKALANDI" görsel kartı. Her maç-seçenek bir kez; iki paylaşım arası bekleme; en büyük açık önce.
 * Ayarlar admin panelinde (tg:settings → gap). Genel "paylaşımı durdur" bunu da durdurur.
 */

export interface GapShared {
  id: string;
  key: string;
  league: string;
  home: string;
  away: string;
  kickoff: string;
  label: string;
  odd: number;
  fair: number;
  gap: number;
  line: boolean;
  at: string;
  /** Karşılaştırılan yurt dışı şirket */
  book?: string;
  /** Takip (tüm açıklar kaydı): görülen en yüksek açık, son durum, kapandığı an */
  maxGap?: number;
  cur?: { odd: number; fair: number; gap: number; at: string };
  closedAt?: string;
  /** Açılış: iddaa'nın ilk görülen oranı ve yurt dışının (Pinnacle) açılış oranından hesaplanan açık */
  open?: { odd: number; fair: number; gap: number; at: string; pinAt?: string } | null;
  /** Ters tercih (ör. 1.5 Üst için 1.5 Alt) ve iddaa oranı: kayıt anındaki ya da bilinen en erken oran */
  opp?: { key: string; label: string; odd?: number };
  /** Sonuç: maç bitince işlenir */
  res?: { hg: number; ag: number; hc?: number; ac?: number; cards?: number; ss?: boolean };
  won?: boolean | null;
  resultSentAt?: string;
}
const LIST_KEY = "tg:gapShared:v1";
const LAST_KEY = "tg:gap:last";
const LOCK_KEY = "tg:gap:lock";
const sentKey = (id: string, key: string) => `tg:gap:${id}:${key}`;

export const loadGapShared = async () => (await getJSON<GapShared[]>(LIST_KEY).catch(() => null)) ?? [];

/** iddaa oranı: tüm iddaa bayi sitelerinde aynıdır */
/** Bir tercihin tam tersi (iki yönlü pazarlarda): Üst ↔ Alt, KG Var ↔ Yok, 1 ↔ X2, X ↔ 12, 2 ↔ 1X */
export function oppositeKey(key: string): string | null {
  const m = key.match(/^(ou|hou|aou|htou|cor|hcor|acor|card):([\d.]+):(o|u)$/);
  if (m) return `${m[1]}:${m[2]}:${m[3] === "o" ? "u" : "o"}`;
  const T: Record<string, string> = { "btts:y": "btts:n", "btts:n": "btts:y", "1x2:1": "dc:X2", "1x2:X": "dc:12", "1x2:2": "dc:1X", "dc:X2": "1x2:1", "dc:12": "1x2:X", "dc:1X": "1x2:2" };
  return T[key] ?? null;
}

function oppOf(p: GapShared, a: Analysis | undefined, open?: Record<string, number>): GapShared["opp"] | undefined {
  const k = oppositeKey(p.key);
  if (!k) return undefined;
  let label = k;
  try {
    const d = describe(k, p.home, p.away);
    label = `${d.market} · ${d.selection}`;
  } catch {
    /* etiket yoksa anahtar kalır */
  }
  const odd = (a ? [...a.match.iddaa, ...(a.match.iddaaStat ?? [])].find((l) => l.key === k)?.odd : undefined) ?? open?.[k];
  return { key: k, label, odd };
}

export const IDDAA_WHERE = "iddaa · Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde";
const fmtLine = (x: number) => x.toFixed(1).replace(".", ",");
const sign = (g: number) => `${g >= 0 ? "+" : "−"}%${Math.abs(g * 100).toFixed(1).replace(".", ",")}`;

function box(label: string, value: string, color: string = C.text) {
  return div(
    { flexDirection: "column", alignItems: "center", padding: "16px 22px", background: C.card, borderRadius: 22, border: `2px solid ${C.line}`, minWidth: 250 },
    div({ fontSize: 26, color: C.muted }, label),
    div({ fontSize: 56, fontWeight: 700, color, marginTop: 4 }, value),
  );
}

/** Kartta gösterilecek oran geçmişi (tüm açıklar kaydından) */
export interface GapHist {
  open?: { odd: number; fair: number; gap: number; at: string } | null;
  found?: { odd: number; fair: number; gap: number; at: string };
}
const hm = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });

function histTable(r: GapRow, h: GapHist) {
  const cols: { t: string; sub: string; v: { odd: number; fair: number; gap: number } | null | undefined }[] = [
    { t: "AÇILIŞ", sub: h.open ? hm(h.open.at) : "—", v: h.open },
    { t: "BULUNDUĞUNDA", sub: h.found ? hm(h.found.at) : "—", v: h.found },
    { t: "ŞİMDİ", sub: hm(new Date().toISOString()), v: { odd: r.odd, fair: r.fairOdd, gap: r.gap } },
  ];
  const cell = (txt: string, color: string = C.text, bold = true) => div({ flex: 1, justifyContent: "center", fontSize: 34, fontWeight: bold ? 700 : 400, color }, txt);
  const lab = (txt: string) => div({ width: 250, fontSize: 24, color: C.muted }, txt);
  return div(
    { flexDirection: "column", marginTop: 22, padding: "18px 24px", borderRadius: 22, background: C.card, border: `2px solid ${C.line}` },
    div({ alignItems: "center" }, lab(""), ...cols.map((c) => div({ flex: 1, flexDirection: "column", alignItems: "center" }, div({ fontSize: 22, fontWeight: 700, color: C.muted, letterSpacing: 1 }, c.t), div({ fontSize: 20, color: C.muted }, c.sub)))),
    div({ alignItems: "center", marginTop: 10 }, lab("iddaa"), ...cols.map((c) => cell(c.v ? c.v.odd.toFixed(2) : "—", C.gold))),
    div({ alignItems: "center", marginTop: 6 }, lab(`${r.book ?? "Yurt dışı"} adil`), ...cols.map((c) => cell(c.v ? c.v.fair.toFixed(2) : "—", C.text, false))),
    div({ alignItems: "center", marginTop: 6 }, lab("Açık"), ...cols.map((c) => cell(c.v ? sign(c.v.gap) : "—", c.v ? (c.v.gap >= 0 ? C.good : "#ff5d6c") : C.muted))),
  );
}

export function gapCard(g: GapMatch, r: GapRow, hist?: GapHist) {
  const a = g.a;
  const time = new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
  const lineTxt =
    isLineGap(r) && r.line
      ? `Çizgi açığı: iddaa ${fmtLine(r.line.line)} ${r.line.side}'e ${r.odd.toFixed(2)} veriyor; yurt dışı bu oranı ${fmtLine(r.line.equivLine!)} ${r.line.side}'te verirdi (${lineGapSize(r)} çizgi fark)`
      : r.line && Number.isFinite(r.line.expected)
        ? `Yurt dışına göre beklenen ${r.line.what}: ${r.line.expected.toFixed(1).replace(".", ",")}`
        : "";
  return div(
    { width: "100%", height: "100%", flexDirection: "column", background: `linear-gradient(135deg, ${C.bg} 0%, #10261f 100%)`, color: C.text, fontFamily: "Inter", padding: "48px 60px" },
    div(
      { alignItems: "center", justifyContent: "space-between" },
      div(
        { alignItems: "center" },
        div({ width: 64, height: 64, borderRadius: 16, background: `linear-gradient(135deg, ${C.accent}, #38bdf8)`, alignItems: "center", justifyContent: "center", fontSize: 38, fontWeight: 700 }, "G"),
        div({ fontSize: 40, fontWeight: 700, marginLeft: 18 }, "goleo"),
        div({ fontSize: 26, fontWeight: 700, background: C.gold, color: "#1a1240", borderRadius: 10, padding: "4px 12px", marginLeft: 10 }, "VIP"),
      ),
      div({ fontSize: 28, fontWeight: 700, color: C.muted }, time),
    ),
    div({ fontSize: 58, fontWeight: 700, color: r.gap >= 0 ? C.good : C.gold, marginTop: 30 }, r.gap >= 0 ? "ORAN AÇIĞI YAKALANDI" : "ORAN AÇIĞI KAPANDI"),
    div({ fontSize: 28, color: C.muted, marginTop: 14 }, a.match.league),
    div(
      { alignItems: "center", justifyContent: "space-between", marginTop: 10 },
      div({ fontSize: 48, fontWeight: 700, flex: 1 }, a.match.home.name),
      div({ fontSize: 32, fontWeight: 700, padding: "0 26px", color: C.muted }, "vs"),
      div({ fontSize: 48, fontWeight: 700, flex: 1, justifyContent: "flex-end", textAlign: "right" }, a.match.away.name),
    ),
    div(
      { flexDirection: "column", marginTop: 26, padding: "24px 32px", borderRadius: 26, background: r.gap >= 0 ? "rgba(34,196,147,0.12)" : "rgba(245,197,66,0.10)", border: `3px solid ${r.gap >= 0 ? C.good : C.gold}` },
      div({ fontSize: 28, color: C.muted }, r.market),
      div({ fontSize: 58, fontWeight: 700, marginTop: 4 }, r.selection),
    ),
    hist
      ? histTable(r, hist)
      : div(
          { marginTop: 24, justifyContent: "space-between" },
          box("iddaa oranı", r.odd.toFixed(2), C.gold),
          box(`${r.book ?? "Yurt dışı"} adil oranı`, r.fairOdd.toFixed(2)),
          box("Açık", sign(r.gap), r.gap >= 0 ? C.good : "#ff5d6c"),
        ),
    div(
      { marginTop: 20, fontSize: 27, color: C.text, flexDirection: "column" },
      div({}, `Oran nerede: ${IDDAA_WHERE}`),
      div({ color: C.muted, marginTop: 6 }, `Karşılaştırma: ${r.book ?? g.reference} (yurt dışı, marjı atılmış adil oran)`),
    ),
    lineTxt ? div({ fontSize: 27, marginTop: 16, color: C.text }, lineTxt) : div({}),
    div({ flex: 1 }),
    div(
      { fontSize: 22, color: C.muted, justifyContent: "space-between" },
      div({}, "18+ · Bilgi amaçlıdır."),
      div({}, "goleo VIP"),
    ),
  );
}

export async function renderGapImage(g: GapMatch, r: GapRow, hist?: GapHist): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(gapCard(g, r, hist), { width: 1200, height: hist ? 1000 : 960, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function gapCaption(g: GapMatch, r: GapRow, hist?: GapHist): string {
  const a = g.a;
  const time = new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return [
    `🔍 <b>ORAN AÇIĞI YAKALANDI</b> · ${time} · ${esc(a.match.league)}`,
    `<b>${esc(a.match.home.name)} – ${esc(a.match.away.name)}</b>`,
    ``,
    `🎯 <b>${esc(r.market)} · ${esc(r.selection)}</b> @ <b>${r.odd.toFixed(2)}</b>`,
    `🏷️ Oran: <b>iddaa</b> (Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı)`,
    `🌍 ${esc(r.book ?? g.reference)} adil oranı ${r.fairOdd.toFixed(2)} · Açık <b>${sign(r.gap)}</b>`,
    hist?.open ? `📈 Açılış (${hm(hist.open.at)}): iddaa ${hist.open.odd.toFixed(2)} · adil ${hist.open.fair.toFixed(2)} · açık ${sign(hist.open.gap)}` : "",
    hist?.found ? `🔎 Bulunduğunda (${hm(hist.found.at)}): iddaa ${hist.found.odd.toFixed(2)} · adil ${hist.found.fair.toFixed(2)} · açık ${sign(hist.found.gap)}` : "",
    `Yurt dışına göre tutma ihtimali %${Math.round(r.pForeign * 100)}`,
    isSuspectGap(r) ? `⚠️ Çok büyük açık: son dakika kadro/saha haberi ya da oran hatası olabilir, oynamadan önce kontrol et.` : "",
    isLineGap(r) && r.line ? `📏 Yurt dışı bu oranı ${fmtLine(r.line.equivLine!)} ${r.line.side}'te verirdi (${lineGapSize(r)} çizgi fark)` : "",
    ``,
    `<i>18+ · Bilgi amaçlıdır.</i>`,
  ]
    .filter((x, i, arr) => x !== "" || arr[i - 1] !== "")
    .join("\n");
}

/** Şartı geçen en büyük açığı kanala gönderir (her maç-seçenek bir kez, beklemeye uyarak). Dönen: gönderilen sayısı */
const RESULT_KEY = "tg:gap:result";
export const gapLastResult = () => getJSON<{ at: string; r: number | string }>(RESULT_KEY).catch(() => null);

export async function shareOddsGaps(analyses: Analysis[], now = Date.now()): Promise<number | string> {
  let r: number | string;
  try {
    r = await shareInner(analyses, now);
  } catch (e) {
    r = `hata: ${(e as Error).message}`;
  }
  await setJSON(RESULT_KEY, { at: new Date(now).toISOString(), r }).catch(() => {});
  return r;
}

async function shareInner(analyses: Analysis[], now: number): Promise<number | string> {
  const cfg = telegramConfig();
  const store = getStore();
  if (!cfg || !store) return "Telegram ayarlı değil";
  if (!(await isTelegramEnabled())) return "paylaşım durdurulmuş";
  const set = (await telegramSettings()).gap;
  if (!set.enabled) return "oran açığı paylaşımı kapalı";
  const last = Number(await store.get(LAST_KEY).catch(() => null)) || 0;
  if (now - last < set.cooldownMin * 60_000) return "bekleme süresi";

  const afFor = await foreignOddsLookup(now);
  const soon = analyses.filter((a) => {
    const t = Date.parse(a.match.kickoff);
    return t > now + 10 * 60_000 && t <= now + set.hoursBefore * 3600_000;
  });
  const cands = scanGaps(soon, set.minGap / 100, now, afFor)
    // yurt dışına göre tutma ihtimali eşiğin üstünde olanlar (ör. %50 üstü)
    .flatMap((g) => g.rows.filter((r) => r.odd >= set.minOdd && r.pForeign * 100 > set.minProb).map((r) => ({ g, r })))
    .sort((x, y) => y.r.gap - x.r.gap);
  if (!cands.length) return "şartı geçen açık yok";

  let pick: (typeof cands)[number] | null = null;
  for (const c of cands)
    if (!(await store.get(sentKey(c.g.a.match.id, c.r.key)).catch(() => "x"))) {
      pick = c;
      break;
    }
  if (!pick) return "uygun açıkların hepsi zaten paylaşıldı";
  // aynı anda iki çalışma olursa yalnız biri gönderir
  if ((await store.incr(LOCK_KEY, 50).catch(() => 2)) !== 1) return 0;
  const sk = sentKey(pick.g.a.match.id, pick.r.key);
  if (!(await store.setNX(sk, new Date(now).toISOString()).catch(() => false))) return 0;
  const sent = await sendGap(pick.g, pick.r, now, await histFor(pick.g.a.match.id, pick.r.key));
  if (!sent.ok) {
    await store.reset(sk).catch(() => {});
    return `hata: ${sent.error}`;
  }
  await store.set(LAST_KEY, String(now));
  return 1;
}

/** Tüm açıklar kaydından bu tercihin açılış / bulunduğunda değerleri */
async function histFor(id: string, key: string): Promise<GapHist | undefined> {
  const p = (await loadAllGaps()).find((x) => x.id === id && x.key === key);
  if (!p) return undefined;
  return { open: p.open ?? undefined, found: { odd: p.odd, fair: p.fair, gap: p.gap, at: p.at } };
}

/** Kartı kanala gönderir ve paylaşım kaydına ekler (sonucu otomatik gönderilir) */
async function sendGap(g: GapMatch, r: GapRow, now: number, hist?: GapHist): Promise<{ ok: boolean; error?: string }> {
  const cfg = telegramConfig();
  if (!cfg) return { ok: false, error: "Telegram ayarlı değil" };
  const pick = { g, r };
  try {
    const res = await sendPhoto(cfg.token, cfg.chat, await renderGapImage(g, r, hist), gapCaption(g, r, hist));
    if (!res.ok) return { ok: false, error: res.error ?? "gönderilemedi" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const a = pick.g.a;
  const list = await loadGapShared();
  list.push({
    id: a.match.id,
    key: pick.r.key,
    league: a.match.league,
    home: a.match.home.name,
    away: a.match.away.name,
    kickoff: a.match.kickoff,
    label: `${pick.r.market} · ${pick.r.selection}`,
    odd: pick.r.odd,
    fair: pick.r.fairOdd,
    gap: pick.r.gap,
    line: isLineGap(pick.r),
    book: pick.r.book ?? pick.g.reference,
    at: new Date(now).toISOString(),
  });
  await setJSON(LIST_KEY, list.slice(-500));
  return { ok: true };
}

/** Admin: oran açığı sayfasındaki bir tercihi hemen paylaş (eşik ve bekleme süresine bakılmaz; aynı tercih bir kez) */
export async function shareGapNow(analyses: Analysis[], matchId: string, key: string, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const store = getStore();
  if (!store) return { ok: false, error: "Veritabanı bağlı değil" };
  const a = analyses.find((x) => x.match.id === matchId);
  if (!a) return { ok: false, error: "Maç bulunamadı" };
  if (Date.parse(a.match.kickoff) <= now) return { ok: false, error: "Maç başlamış" };
  const afFor = await foreignOddsLookup(now);
  const g = gapsFor(a, afFor(a));
  const r = g?.rows.find((x) => x.key === key);
  if (!g || !r) return { ok: false, error: "Bu tercih için yurt dışı oranı bulunamadı" };
  const sk = sentKey(matchId, key);
  if (!(await store.setNX(sk, new Date(now).toISOString()).catch(() => false))) return { ok: false, error: "Bu tercih zaten paylaşıldı" };
  const res = await sendGap(g, r, now, await histFor(matchId, key));
  if (!res.ok) await store.reset(sk).catch(() => {});
  return res;
}

/** Sayfada "paylaşıldı" göstermek için: paylaşılan maç-tercih anahtarları */
export async function sharedGapKeys(): Promise<Set<string>> {
  return new Set((await loadGapShared()).map((p) => `${p.id}|${p.key}`));
}

/* ------------------------------------------------------------ sonuçlar */

const STAT_KEY = /^(cor|hcor|acor|card):/;
const HT_KEY = /^(ht|htou|htft)/;

/** Bitmiş maçların paylaşılan oran açığı tercihlerini sonuçlandırır (maç önü kayıtları + FotMob). Değişen varsa kaydeder. */
export async function settleGapShared(now = Date.now(), budgetMs = 12000): Promise<GapShared[]> {
  return settleList(LIST_KEY, now, budgetMs);
}

export async function settleList(key: string, now: number, budgetMs: number): Promise<GapShared[]> {
  const list = (await getJSON<GapShared[]>(key).catch(() => null)) ?? [];
  const open = list.filter((p) => typeof p.won !== "boolean" && Date.parse(p.kickoff) + 115 * 60_000 < now);
  if (!open.length) return list;
  const deadline = Date.now() + budgetMs;
  const days = new Map<string, Awaited<ReturnType<typeof loadDay>>>();
  let changed = false;
  for (const p of open) {
    if (Date.now() > deadline) break;
    const date = trDate(Date.parse(p.kickoff));
    if (!days.has(date)) days.set(date, await loadDay(date).catch(() => []));
    const e = days.get(date)!.find((x) => x.id === p.id);
    const base = { kickoff: p.kickoff, home: p.home, away: p.away, fotmobId: e?.fotmobId };
    let r: SnapResult | null = e?.result ?? (await fotmobFinalScore(base));
    if (!r) continue;
    if (STAT_KEY.test(p.key) || (HT_KEY.test(p.key) && r.hht === undefined)) r = await withMatchStats(base, r);
    const won = pickWon(p.key, r);
    p.res = { hg: r.hg, ag: r.ag, hc: r.hc, ac: r.ac, cards: r.cards, ...(r.ssId ? { ss: true } : {}) };
    if (typeof won === "boolean") p.won = won;
    else if (Date.parse(p.kickoff) + 3 * 86400_000 < now) p.won = null; // 3 gün sonra hâlâ yoksa: belirsiz
    changed = true;
  }
  if (changed) await saveMerged(list, key);
  return list;
}

/** Listeyi en güncel kayıtla birleştirip kaydeder (bu arada eklenen paylaşımlar kaybolmasın) */
export async function saveMerged(list: GapShared[], key = LIST_KEY) {
  const latest = (await getJSON<GapShared[]>(key).catch(() => null)) ?? [];
  const k = (p: GapShared) => `${p.id}|${p.key}|${p.at}`;
  const mine = new Map(list.map((p) => [k(p), p]));
  const merged = latest.map((p) => {
    const m = mine.get(k(p));
    return m ? { ...p, res: m.res ?? p.res, won: m.won ?? p.won, resultSentAt: m.resultSentAt ?? p.resultSentAt, cur: p.cur ?? m.cur, maxGap: p.maxGap ?? m.maxGap, closedAt: p.closedAt ?? m.closedAt, open: p.open ?? m.open } : p;
  });
  await setJSON(key, merged.slice(key === LIST_KEY ? -500 : -4000));
}

/* ------------------------------------------------------------ tüm açıklar (paylaşılmayanlar dahil) */

const ALL_KEY = "gap:all:v1";
export const loadAllGaps = async () => (await getJSON<GapShared[]>(ALL_KEY).catch(() => null)) ?? [];

/**
 * Sistemin bulduğu her artı açığı (kanalda paylaşılsın paylaşılmasın) ilk görüldüğü andaki oranlarla kaydeder.
 * Her maç-seçenek bir kez. Maç bitince settleAllGaps ile sonuçlanır.
 */
export async function recordAllGaps(analyses: Analysis[], now = Date.now(), opts: { open?: boolean } = {}): Promise<number> {
  if (!getStore()) return 0;
  const afFor = await foreignOddsLookup(now);
  const soon = analyses.filter((a) => {
    const t = Date.parse(a.match.kickoff);
    return t > now && t <= now + 48 * 3600_000;
  });
  // her maçın tüm seçenekleri (eksi açıklar dahil): kayıtlı açıkların güncel durumu için
  const cur = new Map<string, { g: GapMatch; r: GapRow }>();
  for (const a of soon) {
    const af = afFor(a);
    const g = gapsFor(a, af);
    if (!g) continue;
    for (const r of g.rows) cur.set(`${a.match.id}|${r.key}`, { g, r });
  }
  const list = await loadAllGaps();
  const iso = new Date(now).toISOString();
  let changed = false;
  // 0) eski kayıtlarda açılış bulunduğu andan sonraysa düzelt (iddaa açılışı = bilinen en erken oran)
  for (const p of list)
    if (p.open && Date.parse(p.open.at) > Date.parse(p.at)) {
      p.open = { ...p.open, odd: p.odd, gap: p.odd / p.open.fair - 1, at: p.at };
      changed = true;
    }
  // 1) kayıtlıların takibi (başlamamış maçlar)
  for (const p of list) {
    if (Date.parse(p.kickoff) <= now) continue;
    const c = cur.get(`${p.id}|${p.key}`);
    if (!c) continue; // yurt dışı oranı şu an yok: durum bilinmiyor
    p.cur = { odd: c.r.odd, fair: c.r.fairOdd, gap: c.r.gap, at: iso };
    p.maxGap = Math.max(p.maxGap ?? p.gap, c.r.gap);
    if (c.r.gap < 0 && !p.closedAt) p.closedAt = iso;
    else if (c.r.gap >= 0 && p.closedAt) p.closedAt = undefined; // yeniden açıldı
    changed = true;
  }
  // 2) yeni artı açıklar
  const seen = new Set(list.map((p) => `${p.id}|${p.key}`));
  let added = 0;
  for (const [k, { g, r }] of cur) {
    if (r.gap < 0 || seen.has(k)) continue;
    seen.add(k);
    list.push({
      id: g.a.match.id, key: r.key, league: g.a.match.league, home: g.a.match.home.name, away: g.a.match.away.name, kickoff: g.a.match.kickoff,
      label: `${r.market} · ${r.selection}`, odd: r.odd, fair: r.fairOdd, gap: r.gap, line: isLineGap(r), book: r.book ?? g.reference, at: iso,
      maxGap: r.gap, cur: { odd: r.odd, fair: r.fairOdd, gap: r.gap, at: iso },
    });
    added++;
  }
  // 2b) ters tercih ve oranı (yeni kayıtlar ve eski kayıtlarda eksikse)
  {
    const byId = new Map(analyses.map((a) => [a.match.id, a]));
    const openDays = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
    for (const p of list) {
      if (p.opp?.odd !== undefined || !oppositeKey(p.key)) continue;
      const d = trDate(Date.parse(p.kickoff));
      if (!openDays.has(d)) openDays.set(d, await loadIddaaOpen(d).catch(() => ({})));
      const a = Date.parse(p.kickoff) > now ? byId.get(p.id) : undefined; // başlamış maçta canlı oran olabilir: açılışı kullan
      const o = oppOf(p, a, openDays.get(d)?.[p.id]?.l);
      if (o && (o.odd !== undefined || !p.opp)) {
        p.opp = o;
        changed = true;
      }
    }
  }
  // 3) açılış oranları: iddaa ilk görülen + Pinnacle açılış (geçmiş oranlar; 5 sn kuralı, çalışma başına en çok 6 maç)
  await recordIddaaOpen(soon, now).catch(() => 0);
  const needOpen = list.filter((p) => p.open === undefined && Date.parse(p.kickoff) > now);
  if (opts.open !== false && needOpen.length && (await takeHistLock())) {
    try {
      const byId = new Map(soon.map((a) => [a.match.id, a]));
      const opens = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
      const done = new Map<string, { odds: AfOdds; at: string } | null>();
      let calls = 0;
      for (const p of needOpen) {
        const a = byId.get(p.id);
        const af = a ? afFor(a) : null;
        const fid = af && typeof af.id === "string" && String(af.id).startsWith("id") ? String(af.id) : null;
        if (!a || !fid) continue;
        if (!done.has(fid)) {
          if (calls >= 6) break;
          if (calls > 0) await new Promise((r) => setTimeout(r, 5200));
          done.set(fid, await openingOdds(fid).catch(() => null));
          calls++;
        }
        const pin = done.get(fid);
        const d = trDate(Date.parse(p.kickoff));
        if (!opens.has(d)) opens.set(d, await loadIddaaOpen(d));
        const io = opens.get(d)![p.id];
        if (!pin || !io || !io.l[p.key]) { p.open = null; changed = true; continue; }
        const lines = Object.entries(io.l).map(([k, odd]) => ({ key: k, odd }));
        const aOpen = { ...a, match: { ...a.match, iddaa: lines, iddaaStat: undefined } }; // açılış satırlarının hepsi taranır
        const row = gapsFor(aOpen, pin.odds)?.rows.find((r) => r.key === p.key);
        // iddaa açılışı: bilinen en erken oran (açık, ilk kayıttan önce bulunduysa bulunduğu andaki oran)
        const ioAt = io.k?.[p.key] ?? io.at; // seçeneğin iddaa'da ilk görüldüğü an
        const early = Date.parse(p.at) < Date.parse(ioAt);
        const odd = early ? p.odd : row?.odd ?? 0;
        p.open = row ? { odd, fair: row.fairOdd, gap: odd / row.fairOdd - 1, at: early ? p.at : ioAt, pinAt: pin.at } : null;
        changed = true;
      }
    } finally {
      await releaseHistLock();
    }
  }
  if (added || changed) await saveAllMerged(list);
  return added;
}

/** Tüm açıklar kaydını, bu arada yazılan sonuçları kaybetmeden kaydet */
async function saveAllMerged(list: GapShared[]) {
  const latest = await loadAllGaps();
  const res = new Map(latest.filter((p) => typeof p.won === "boolean" || p.res).map((p) => [`${p.id}|${p.key}`, p]));
  for (const p of list) {
    const l = res.get(`${p.id}|${p.key}`);
    if (l && typeof p.won !== "boolean") { p.won = l.won; p.res = l.res; }
  }
  await setJSON(ALL_KEY, list.slice(-4000));
}

export const settleAllGaps = (now = Date.now(), budgetMs = 12000) => settleList(ALL_KEY, now, budgetMs);

/** Bir günün (Türkiye) tüm açıklarının özeti */
export function gapDaySummary(list: GapShared[], date: string) {
  const day = list.filter((p) => trDate(Date.parse(p.kickoff)) === date);
  const decided = day.filter((p) => typeof p.won === "boolean");
  const won = decided.filter((p) => p.won).length;
  const profit = decided.reduce((s, p) => s + (p.won ? (p.odd - 1) * 100 : -100), 0);
  // ters tercihler: aynı maçta tam tersi oynansaydı (iki yönlü pazarlarda sonuç tam terstir)
  const opp = decided.filter((p) => p.opp);
  const oppWon = opp.filter((p) => !p.won).length;
  const oppPriced = opp.filter((p) => p.opp!.odd);
  const oppProfit = oppPriced.reduce((s, p) => s + (!p.won ? (p.opp!.odd! - 1) * 100 : -100), 0);
  return { found: day.length, decided: decided.length, won, profit, opp: { decided: opp.length, won: oppWon, priced: oppPriced.length, profit: oppProfit } };
}

export function statLine(p: GapShared): string {
  const r = p.res;
  if (!r) return "";
  if (/^(cor|hcor|acor):/.test(p.key) && typeof r.hc === "number") return `Korner ${r.hc}-${r.ac} (toplam ${r.hc + (r.ac ?? 0)})`;
  if (/^card:/.test(p.key) && typeof r.cards === "number") return `Toplam kart ${r.cards}`;
  return "";
}

function gapResultCard(p: GapShared, tag: "acik" | "manual" = "acik") {
  const won = !!p.won;
  const color = won ? C.good : "#ff5d6c";
  const extra = statLine(p);
  return div(
    { width: "100%", height: "100%", flexDirection: "column", background: `linear-gradient(135deg, ${C.bg} 0%, #10261f 100%)`, color: C.text, fontFamily: "Inter", padding: "44px 56px" },
    div(
      { alignItems: "center", justifyContent: "space-between" },
      div(
        { alignItems: "center" },
        div({ width: 60, height: 60, borderRadius: 16, background: `linear-gradient(135deg, ${C.accent}, #38bdf8)`, alignItems: "center", justifyContent: "center", fontSize: 36, fontWeight: 700 }, "G"),
        div({ fontSize: 38, fontWeight: 700, marginLeft: 16 }, "goleo"),
        div({ fontSize: 24, fontWeight: 700, background: C.gold, color: "#1a1240", borderRadius: 10, padding: "4px 12px", marginLeft: 10 }, "VIP"),
      ),
      div({ fontSize: 26, fontWeight: 700, color: C.muted }, tag === "manual" ? "GÜNÜN TERCİHİ SONUCU" : "ORAN AÇIĞI SONUCU"),
    ),
    div({ fontSize: 26, color: C.muted, marginTop: 30 }, p.league),
    div(
      { alignItems: "center", justifyContent: "space-between", marginTop: 10 },
      div({ fontSize: 46, fontWeight: 700, flex: 1 }, p.home),
      div({ fontSize: 66, fontWeight: 700, padding: "0 30px", color: C.gold }, `${p.res?.hg ?? 0} - ${p.res?.ag ?? 0}`),
      div({ fontSize: 46, fontWeight: 700, flex: 1, justifyContent: "flex-end", textAlign: "right" }, p.away),
    ),
    extra ? div({ fontSize: 30, color: C.text, marginTop: 14, justifyContent: "center" }, extra) : div({}),
    div(
      { marginTop: 26, alignItems: "center", justifyContent: "space-between", padding: "24px 30px", borderRadius: 26, border: `3px solid ${color}`, background: won ? "rgba(34,196,147,0.14)" : "rgba(255,93,108,0.14)" },
      div(
        { flexDirection: "column", maxWidth: 760 },
        div({ fontSize: 26, color: C.muted }, tag === "manual" ? "Günün tercihi" : "Oran açığı tercihi"),
        div({ fontSize: 46, fontWeight: 700, marginTop: 4 }, p.label),
        div(
          { fontSize: 26, color: C.muted, marginTop: 6 },
          p.fair > 0 ? `iddaa ${p.odd.toFixed(2)} · ${p.book ?? "yurt dışı"} adil ${p.fair.toFixed(2)} · açık ${sign(p.gap)}` : `iddaa ${p.odd.toFixed(2)}`,
        ),
      ),
      div({ fontSize: 58, fontWeight: 700, color }, won ? "KAZANDI" : "KAYBETTİ"),
    ),
    div({ flex: 1 }),
    div({ fontSize: 22, color: C.muted, justifyContent: "space-between" }, div({}, "Maç sonu · 18+ · Bilgi amaçlıdır."), div({}, "goleo VIP")),
  );
}

export async function renderGapResult(p: GapShared, tag: "acik" | "manual" = "acik"): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(gapResultCard(p, tag), { width: 1200, height: 660, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Sonuçlanan oran açığı paylaşımlarının "kazandı / kaybetti" mesajı (eski paylaşımlar dahil).
 * force: admin düğmesi (ayar / durdurma bakılmaz). max: bu çalışmada en çok kaç mesaj.
 */
export async function postGapResults(now = Date.now(), force = false, max = 3): Promise<number | string> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return "Telegram ayarlı değil";
  if (!force) {
    if (!(await isTelegramEnabled())) return "paylaşım durdurulmuş";
    const set = (await telegramSettings()).gap;
    if (!set.enabled || set.results === false) return "oran açığı sonuç paylaşımı kapalı";
  }
  const list = await settleGapShared(now, 25_000); // birikmiş sonuçlar için geniş süre
  const ready = list.filter((p) => typeof p.won === "boolean" && !p.resultSentAt).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let sent = 0;
  for (const p of ready) {
    if (sent >= max) break;
    try {
      const r = await sendPhoto(
        cfg.token,
        cfg.chat,
        await renderGapResult(p),
        [
          `${p.won ? "✅ <b>KAZANDI</b>" : "❌ <b>KAYBETTİ</b>"} · ${esc(p.label)} @ ${p.odd.toFixed(2)}`,
          `${esc(p.home)} <b>${p.res?.hg}-${p.res?.ag}</b> ${esc(p.away)}${statLine(p) ? ` · ${statLine(p)}` : ""}`,
          `<i>Oran açığı · ${esc(p.league)}</i>`,
          ...(p.res?.ss ? [`<i>Sonuç verisi: Powered by SportScore</i>`] : []),
        ].join("\n"),
      );
      if (!r.ok) break;
      p.resultSentAt = new Date().toISOString();
      sent++;
    } catch {
      break;
    }
  }
  if (sent) await saveMerged(list);
  return sent;
}
