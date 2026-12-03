import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { gapsFor } from "./oddsGap";
import { loadOpDay } from "./providers/oddsPapi";
import { C, div, isTelegramEnabled, loadFonts, sendPhoto, telegramConfig } from "./telegram";
import { fotmobFinalScore, loadDay, pickWon, trDate, withMatchStats, type SnapResult } from "./tracking";
import type { Analysis } from "./types";

/**
 * Günün kuponları: o günün (Türkiye saati) maçlarından, yurt dışına (Pinnacle) göre birlikte tutma ihtimali en yüksek
 * 2 maçlık, toplam oranı 1.90–2.20 arası 2 kupon. İki kuponda maçlar farklıdır. Kupon gün içinde bir kez oluşturulur.
 */

export const KUPON_MIN = 1.9;
export const KUPON_MAX = 2.2;
/** Kuponlar bu saatten (TR) sonra oluşturulur: yurt dışı oranların çoğu sabaha kadar gelir */
export const KUPON_HOUR = 9;

export interface KuponLeg {
  id: string;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  key: string;
  market: string;
  selection: string;
  odd: number;
  /** yurt dışına göre tutma ihtimali */
  p: number;
  book?: string;
  res?: { hg: number; ag: number; hc?: number; ac?: number; cards?: number; ss?: boolean };
  won?: boolean | null;
}
export interface Kupon {
  legs: KuponLeg[];
  odd: number;
  won?: boolean | null;
  sharedAt?: string;
  resultSentAt?: string;
}
export interface KuponDay {
  date: string;
  at: string;
  kupons: Kupon[];
  /** şartlara uyan kupon bulunamadıysa açıklama */
  note?: string;
}

const dayKey = (d: string) => `kupon:${d}`;
const DAYS_KEY = "kupon:days";
const STAT_KEY = /^(cor|hcor|acor|card):/;
const HT_KEY = /^(ht|htou|htft)/;

export const loadKuponDay = (date: string) => getJSON<KuponDay>(dayKey(date)).catch(() => null);
const saveDay = async (d: KuponDay) => {
  await setJSON(dayKey(d.date), d);
  const days = (await getJSON<string[]>(DAYS_KEY).catch(() => null)) ?? [];
  if (!days.includes(d.date)) await setJSON(DAYS_KEY, [...days, d.date].sort().slice(-120));
};

/** Aday tercihler: yurt dışı oranı birebir olan (ya da 1X2'den çıkan çifte şans) ve tek başına 1.25–1.75 oranlı */
function candidates(analyses: Analysis[], date: string, now: number, afFor: Awaited<ReturnType<typeof foreignOddsLookup>>, fx?: Record<string, { league?: string }>): KuponLeg[] {
  const out: KuponLeg[] = [];
  for (const a of analyses) {
    const t = Date.parse(a.match.kickoff);
    if (trDate(t) !== date || t < now + 30 * 60_000) continue;
    const af = afFor(a);
    const g = gapsFor(a, af);
    if (!g) continue;
    const league = (af && fx?.[String(af.id)]?.league) || a.match.league;
    for (const r of g.rows) {
      if (!r.direct && !r.key.startsWith("dc:")) continue;
      if (r.odd < 1.25 || r.odd > 1.75 || r.pForeign < 0.5) continue;
      const leg: KuponLeg = {
        id: a.match.id, home: a.match.home.name, away: a.match.away.name, league, kickoff: a.match.kickoff,
        key: r.key, market: r.market, selection: r.selection, odd: r.odd, p: r.pForeign, book: r.book ?? g.reference,
      };
      out.push(leg);
    }
  }
  return out;
}

/** En yüksek birlikte tutma ihtimalli iki farklı maç; toplam oran şartı ile */
function bestPair(c: KuponLeg[], used: Set<string>): Kupon | null {
  const list = c.filter((x) => !used.has(x.id)).sort((x, y) => y.p - x.p).slice(0, 250);
  let best: { k: Kupon; p: number } | null = null;
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i],
        b = list[j];
      if (a.id === b.id) continue;
      const odd = Math.round(a.odd * b.odd * 100) / 100;
      if (odd < KUPON_MIN || odd > KUPON_MAX) continue;
      const p = a.p * b.p;
      if (!best || p > best.p) best = { k: { legs: [a, b].sort((x, y) => x.kickoff.localeCompare(y.kickoff)), odd }, p };
    }
  return best?.k ?? null;
}

export function selectKupons(c: KuponLeg[]): Kupon[] {
  const used = new Set<string>();
  const out: Kupon[] = [];
  for (let n = 0; n < 2; n++) {
    const k = bestPair(c, used);
    if (!k) break;
    k.legs.forEach((l) => used.add(l.id));
    out.push(k);
  }
  return out;
}

/** Bugünün kuponları yoksa (saat KUPON_HOUR'dan sonra) oluşturur. force: admin yeniden oluşturma (paylaşılmamışsa) */
export async function ensureKupons(analyses: Analysis[], now = Date.now(), force = false): Promise<KuponDay | null> {
  if (!getStore()) return null;
  const date = trDate(now);
  const cur = await loadKuponDay(date);
  if (cur && !force) return cur;
  if (cur && force && cur.kupons.some((k) => k.sharedAt)) return cur;
  const hour = Number(new Date(now + 3 * 3600_000).toISOString().slice(11, 13));
  if (!force && hour < KUPON_HOUR) return null;
  const afFor = await foreignOddsLookup(now);
  const fx = (await loadOpDay().catch(() => null))?.fx as Record<string, { league?: string }> | undefined;
  const kupons = selectKupons(candidates(analyses, date, now, afFor, fx));
  const day: KuponDay = {
    date, at: new Date(now).toISOString(), kupons,
    note: kupons.length < 2 ? `Bugün şartlara uyan ${kupons.length ? "yalnız 1" : "hiç"} kupon bulundu (2 maç, toplam 1.90–2.20, yurt dışı oranı olan maçlar).` : undefined,
  };
  await saveDay(day);
  return day;
}

export async function settleLeg(l: KuponLeg): Promise<boolean> {
  if (typeof l.won === "boolean" || l.won === null) return false;
  if (Date.parse(l.kickoff) + 115 * 60_000 > Date.now()) return false;
  const e = (await loadDay(trDate(Date.parse(l.kickoff))).catch(() => [])).find((x) => x.id === l.id);
  const base = { kickoff: l.kickoff, home: l.home, away: l.away, fotmobId: e?.fotmobId };
  let r: SnapResult | null = e?.result ?? (await fotmobFinalScore(base));
  if (!r) {
    if (Date.parse(l.kickoff) + 3 * 86400_000 < Date.now()) {
      l.won = null;
      return true;
    }
    return false;
  }
  if (STAT_KEY.test(l.key) || (HT_KEY.test(l.key) && r.hht === undefined)) r = await withMatchStats(base, r);
  const w = pickWon(l.key, r);
  l.res = { hg: r.hg, ag: r.ag, hc: r.hc, ac: r.ac, cards: r.cards, ...(r.ssId ? { ss: true } : {}) };
  if (typeof w === "boolean") l.won = w;
  else if (Date.parse(l.kickoff) + 3 * 86400_000 < Date.now()) l.won = null;
  return true;
}

/** Günün kupon bacaklarını sonuçlandırır */
export async function settleKupons(date: string): Promise<KuponDay | null> {
  const d = await loadKuponDay(date);
  if (!d) return null;
  let ch = false;
  for (const k of d.kupons) {
    for (const l of k.legs) if (await settleLeg(l).catch(() => false)) ch = true;
    const prev = k.won;
    if (k.legs.some((l) => l.won === false)) k.won = false;
    else if (k.legs.every((l) => l.won === true)) k.won = true;
    else if (k.legs.every((l) => typeof l.won === "boolean" || l.won === null) && k.legs.some((l) => l.won === null)) k.won = null;
    if (k.won !== prev) ch = true;
  }
  if (ch) await setJSON(dayKey(date), d);
  return d;
}

/** Karne: son `days` gün (0 = tümü) */
export async function kuponStats(days = 0, now = Date.now()) {
  const all = (await getJSON<string[]>(DAYS_KEY).catch(() => null)) ?? [];
  const from = days ? trDate(now - (days - 1) * 86400_000) : "0000";
  const list = (await Promise.all(all.filter((d) => d >= from).map((d) => loadKuponDay(d)))).filter((d): d is KuponDay => !!d);
  const ks = list.flatMap((d) => d.kupons);
  const dec = ks.filter((k) => typeof k.won === "boolean");
  const won = dec.filter((k) => k.won).length;
  const profit = dec.reduce((s, k) => s + (k.won ? (k.odd - 1) * 100 : -100), 0);
  const legs = ks.flatMap((k) => k.legs).filter((l) => typeof l.won === "boolean");
  return { total: ks.length, decided: dec.length, won, profit, legs: legs.length, legsWon: legs.filter((l) => l.won).length, days: list };
}

/* ------------------------------------------------------------ kanal görseli */

const tm = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });

function legRow(l: KuponLeg, result: boolean) {
  const col = l.won === true ? C.good : l.won === false ? "#ff5d6c" : C.line;
  return div(
    { alignItems: "center", justifyContent: "space-between", padding: "22px 26px", marginTop: 16, borderRadius: 22, background: C.card, border: `3px solid ${result ? col : C.line}` },
    div(
      { flexDirection: "column", maxWidth: 820 },
      div({ fontSize: 24, color: C.muted }, `${tm(l.kickoff)} · ${l.league}`),
      div({ fontSize: 36, fontWeight: 700, marginTop: 4 }, `${l.home} – ${l.away}`),
      div({ fontSize: 30, color: C.text, marginTop: 6 }, `${l.market} · ${l.selection}${result && l.res ? `  (${l.res.hg}-${l.res.ag})` : ""}`),
    ),
    div(
      { flexDirection: "column", alignItems: "flex-end" },
      div({ fontSize: 50, fontWeight: 700, color: C.gold }, l.odd.toFixed(2)),
      result ? div({ fontSize: 26, fontWeight: 700, color: col }, l.won === true ? "TUTTU" : l.won === false ? "YATTI" : "—") : div({}),
    ),
  );
}

export function kuponCard(k: Kupon, n: number, date: string, result = false) {
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("tr-TR", { day: "2-digit", month: "long", weekday: "long" });
  const head = result ? (k.won ? "KUPON TUTTU" : "KUPON YATTI") : `GÜNÜN KUPONU ${n}`;
  const headCol = result ? (k.won ? C.good : "#ff5d6c") : C.gold;
  return div(
    { width: "100%", height: "100%", flexDirection: "column", background: `linear-gradient(135deg, ${C.bg} 0%, #1c1240 100%)`, color: C.text, fontFamily: "Inter", padding: "48px 60px" },
    div(
      { alignItems: "center", justifyContent: "space-between" },
      div(
        { alignItems: "center" },
        div({ width: 64, height: 64, borderRadius: 16, background: `linear-gradient(135deg, ${C.accent}, #38bdf8)`, alignItems: "center", justifyContent: "center", fontSize: 38, fontWeight: 700 }, "G"),
        div({ fontSize: 40, fontWeight: 700, marginLeft: 18 }, "goleo"),
        div({ fontSize: 26, fontWeight: 700, background: C.gold, color: "#1a1240", borderRadius: 10, padding: "4px 12px", marginLeft: 10 }, "VIP"),
      ),
      div({ fontSize: 28, fontWeight: 700, color: C.muted }, day),
    ),
    div({ fontSize: 60, fontWeight: 700, color: headCol, marginTop: 30 }, head),
    div({ fontSize: 28, color: C.muted, marginTop: 8 }, result ? `Günün kuponu ${n}` : "2 maç · yurt dışına göre en güçlü ikili"),
    ...k.legs.map((l) => legRow(l, result)),
    div(
      { marginTop: 24, alignItems: "center", justifyContent: "space-between", padding: "22px 30px", borderRadius: 24, background: "rgba(245,197,66,0.10)", border: `3px solid ${C.gold}` },
      div({ fontSize: 34, fontWeight: 700 }, "Toplam oran"),
      div({ fontSize: 70, fontWeight: 700, color: C.gold }, k.odd.toFixed(2)),
    ),
    div({ flex: 1 }),
    div({ fontSize: 24, color: C.muted }, "Oran: iddaa · Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı"),
    div({ fontSize: 22, color: C.muted, justifyContent: "space-between", marginTop: 10 }, div({}, "18+ · Bilgi amaçlıdır."), div({}, "goleo VIP · @goleoresmi")),
  );
}

export async function renderKupon(k: Kupon, n: number, date: string, result = false): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(kuponCard(k, n, date, result), { width: 1200, height: 1000, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Admin: kuponu kanalda paylaş (her kupon bir kez) */
export async function shareKupon(date: string, idx: number): Promise<{ ok: boolean; error?: string }> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return { ok: false, error: "Telegram ayarlı değil" };
  const d = await loadKuponDay(date);
  const k = d?.kupons[idx];
  if (!d || !k) return { ok: false, error: "Kupon bulunamadı" };
  if (k.sharedAt) return { ok: false, error: "Bu kupon zaten paylaşıldı" };
  if (k.legs.some((l) => Date.parse(l.kickoff) <= Date.now())) return { ok: false, error: "Kupondaki bir maç başladı" };
  const caption = [
    `🎟️ <b>GÜNÜN KUPONU ${idx + 1}</b>`,
    ``,
    ...k.legs.map((l) => `⚽ ${tm(l.kickoff)} · ${esc(l.home)} – ${esc(l.away)}\n🎯 <b>${esc(l.market)} · ${esc(l.selection)}</b> @ <b>${l.odd.toFixed(2)}</b>`),
    ``,
    `💰 Toplam oran: <b>${k.odd.toFixed(2)}</b>`,
    `🏷️ Oran: iddaa (tüm iddaa sitelerinde aynı)`,
    `<i>18+ · Bilgi amaçlıdır.</i>`,
  ].join("\n");
  try {
    const r = await sendPhoto(cfg.token, cfg.chat, await renderKupon(k, idx + 1, date), caption);
    if (!r.ok) return { ok: false, error: r.error ?? "gönderilemedi" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const latest = (await loadKuponDay(date)) ?? d;
  latest.kupons[idx].sharedAt = new Date().toISOString();
  await setJSON(dayKey(date), latest);
  return { ok: true };
}

/** Paylaşılmış kuponların sonucunu kanala gönderir */
export async function postKuponResults(dates: string[]): Promise<number> {
  const cfg = telegramConfig();
  if (!cfg || !(await isTelegramEnabled().catch(() => false))) return 0;
  let sent = 0;
  for (const date of dates) {
    const d = await loadKuponDay(date);
    if (!d) continue;
    let ch = false;
    for (const [i, k] of d.kupons.entries()) {
      if (!k.sharedAt || k.resultSentAt || typeof k.won !== "boolean") continue;
      const caption = [
        `${k.won ? "✅ <b>KUPON TUTTU</b>" : "❌ <b>KUPON YATTI</b>"} · Günün kuponu ${i + 1} @ ${k.odd.toFixed(2)}`,
        ...k.legs.map((l) => `${l.won ? "✅" : l.won === false ? "❌" : "➖"} ${esc(l.home)} <b>${l.res?.hg ?? "-"}-${l.res?.ag ?? "-"}</b> ${esc(l.away)} · ${esc(l.selection)}`),
        ...(k.legs.some((l) => l.res?.ss) ? [`<i>Sonuç verisi: Powered by SportScore</i>`] : []),
      ].join("\n");
      try {
        const r = await sendPhoto(cfg.token, cfg.chat, await renderKupon(k, i + 1, date, true), caption);
        if (!r.ok) break;
        k.resultSentAt = new Date().toISOString();
        ch = true;
        sent++;
      } catch {
        break;
      }
    }
    if (ch) await setJSON(dayKey(date), d);
  }
  return sent;
}
