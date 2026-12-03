import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { describe } from "./markets";
import { gapsFor } from "./oddsGap";
import { C, div, loadFonts, sendPhoto, telegramConfig } from "./telegram";
import { cachedFetch } from "./providers/cache";
import { renderGapResult, saveMerged, settleList, statLine, type GapShared } from "./tgGap";
import type { Analysis } from "./types";

/**
 * Admin elle paylaşım: lig / takım / karşılaşma aranır, iddaa bülteninden tercih seçilir, görselli ve yazılı kanala gider.
 * Paylaşılanlar kaydedilir; maç bitince sonuçlanır ve sonucu kanala gönderilir.
 */

export const MANUAL_KEY = "tg:manual:v1";
export interface ManualShared extends GapShared {
  note?: string;
  /** elle | dusen | donus-dusen | canli */
  src?: string;
  /** canlı paylaşımda dakika ve skor (ör. "canlı 34' 1-0") */
  live?: string;
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Başlamamış maçlarda arama: her kelime lig, ev sahibi ya da deplasman adında geçmeli */
export function searchMatches(analyses: Analysis[], q: string, now = Date.now(), limit = 40): Analysis[] {
  const words = norm(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  return analyses
    .filter((a) => Date.parse(a.match.kickoff) > now)
    .filter((a) => {
      const hay = norm(`${a.match.league} ${a.match.home.name} ${a.match.away.name}`);
      return words.every((w) => hay.includes(w));
    })
    .sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff))
    .slice(0, limit);
}

export interface PickOption {
  key: string;
  category: string;
  market: string;
  selection: string;
  odd: number;
  /** yurt dışı (Pinnacle) adil oranı ve açık; varsa */
  fair?: number;
  gap?: number;
}

/** Maçın iddaa'daki tüm seçenekleri, pazara göre gruplu sıralı */
export async function pickOptions(a: Analysis, now = Date.now()): Promise<PickOption[]> {
  const afFor = await foreignOddsLookup(now).catch(() => null);
  const rows = new Map((gapsFor(a, afFor?.(a) ?? null)?.rows ?? []).map((r) => [r.key, r]));
  const out: PickOption[] = [];
  const seen = new Set<string>();
  for (const l of [...a.match.iddaa, ...(a.match.iddaaStat ?? [])]) {
    if (seen.has(l.key)) continue;
    seen.add(l.key);
    try {
      const d = describe(l.key, a.match.home.name, a.match.away.name);
      const r = rows.get(l.key);
      out.push({ key: l.key, category: d.category, market: d.market, selection: d.selection, odd: l.odd, fair: r?.fairOdd, gap: r?.gap });
    } catch {
      /* tanınmayan seçenek */
    }
  }
  // sık kullanılanlar önce: sonuç pazarları, sonra gol, ilk yarı, İY/MS, korner, kart
  const ORDER = ["Sonuç", "Gol", "İlk Yarı", "İY/MS", "Korner", "Kart"];
  const MAIN = ["Maç Sonucu", "Çifte Şans", "Karşılıklı Gol", "Alt/Üst 2.5"];
  const rank = (o: PickOption) => {
    const m = MAIN.indexOf(o.market);
    return m >= 0 ? m : 10 + (ORDER.indexOf(o.category) + 1 || 9);
  };
  return out.map((o, i) => [o, i] as const).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([o]) => o);
}

const sign = (g: number) => `${g >= 0 ? "+" : "−"}%${Math.abs(g * 100).toFixed(1).replace(".", ",")}`;

/** Görsel/metin seçenekleri: başlık (ör. ORAN DÜŞÜYOR), ek bilgi satırı, canlı durum */
export interface ShareOpts {
  title?: string;
  info?: string;
  live?: { min: number; hg: number; ag: number };
  /** kayıt kaynağı: elle | dusen | donus-dusen | canli */
  src?: string;
}

export function manualCard(a: Analysis, p: PickOption, note?: string, o: ShareOpts = {}) {
  const time = o.live
    ? `CANLI · ${o.live.min}'`
    : new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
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
      o.live
        ? div({ fontSize: 30, fontWeight: 700, color: "#fff", background: "#ff3b4e", borderRadius: 12, padding: "6px 16px" }, time)
        : div({ fontSize: 28, fontWeight: 700, color: C.muted }, time),
    ),
    div({ fontSize: 56, fontWeight: 700, color: C.gold, marginTop: 30 }, o.title ?? (o.live ? "CANLI TERCİH" : "GÜNÜN TERCİHİ")),
    div({ fontSize: 28, color: C.muted, marginTop: 14 }, o.live ? "Maç oynanıyor · canlı oran" : a.match.league),
    div(
      { alignItems: "center", justifyContent: "space-between", marginTop: 10 },
      div({ fontSize: 50, fontWeight: 700, flex: 1 }, a.match.home.name),
      o.live
        ? div({ fontSize: 60, fontWeight: 700, padding: "0 26px", color: C.gold }, `${o.live.hg} - ${o.live.ag}`)
        : div({ fontSize: 32, fontWeight: 700, padding: "0 26px", color: C.muted }, "vs"),
      div({ fontSize: 50, fontWeight: 700, flex: 1, justifyContent: "flex-end", textAlign: "right" }, a.match.away.name),
    ),
    div(
      { marginTop: 30, padding: "26px 34px", borderRadius: 26, background: "rgba(124,92,255,0.14)", border: `3px solid ${C.accent}`, alignItems: "center", justifyContent: "space-between" },
      div({ flexDirection: "column", maxWidth: 760 }, div({ fontSize: 30, color: C.muted }, p.market), div({ fontSize: 62, fontWeight: 700, marginTop: 6 }, p.selection)),
      div({ flexDirection: "column", alignItems: "flex-end" }, div({ fontSize: 26, color: C.muted }, "iddaa oranı"), div({ fontSize: 86, fontWeight: 700, color: C.gold }, p.odd.toFixed(2))),
    ),
    o.info ? div({ fontSize: 30, marginTop: 20, color: C.text }, o.info) : div({}),
    p.fair && p.gap !== undefined && p.gap >= 0
      ? div({ fontSize: 28, marginTop: 14, color: C.text }, `Pinnacle adil oranı ${p.fair.toFixed(2)} · oran açığı ${sign(p.gap)}`)
      : div({}),
    note ? div({ fontSize: 30, marginTop: 16, color: C.text, lineHeight: 1.35 }, note.slice(0, 220)) : div({}),
    div({ flex: 1 }),
    div({ fontSize: 24, color: C.muted }, "Oran: iddaa · Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı"),
    div({ fontSize: 22, color: C.muted, justifyContent: "space-between", marginTop: 10 }, div({}, "18+ · Bilgi amaçlıdır."), div({}, "goleo VIP · @goleoresmi")),
  );
}

export async function renderManualImage(a: Analysis, p: PickOption, note?: string, o: ShareOpts = {}): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(manualCard(a, p, note, o), { width: 1200, height: 900, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function manualCaption(a: Analysis, p: PickOption, note?: string, o: ShareOpts = {}): string {
  const time = o.live
    ? `🔴 CANLI ${o.live.min}' · ${o.live.hg}-${o.live.ag}`
    : new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return [
    `⭐ <b>${esc(o.title ?? (o.live ? "CANLI TERCİH" : "GÜNÜN TERCİHİ"))}</b> · ${time} · ${esc(a.match.league)}`,
    `<b>${esc(a.match.home.name)} – ${esc(a.match.away.name)}</b>`,
    `🎯 <b>${esc(p.market)} · ${esc(p.selection)}</b> @ <b>${p.odd.toFixed(2)}</b>`,
    o.info ? `📉 ${esc(o.info)}` : "",
    p.fair && p.gap !== undefined && p.gap >= 0 ? `🌍 Pinnacle adil oranı ${p.fair.toFixed(2)} · oran açığı ${sign(p.gap)}` : "",
    note ? `📝 ${esc(note)}` : "",
    `🏷️ Oran: <b>iddaa</b> (Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı)`,
    `<i>18+ · Bilgi amaçlıdır.</i>`,
  ]
    .filter((x) => x !== "")
    .join("\n");
}

export const loadManual = async () => (await getJSON<ManualShared[]>(MANUAL_KEY).catch(() => null)) ?? [];

/** Hazır maç ve tercihi kanala gönderir ve kaydeder (sonucu maç bitince otomatik gider) */
export async function sendManual(a: Analysis, p: PickOption, note?: string, o: ShareOpts = {}, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return { ok: false, error: "Telegram ya da veritabanı ayarlı değil" };
  const n = note?.trim() || undefined;
  const list = await loadManual();
  if (list.some((x) => x.id === a.match.id && x.key === p.key && !o.live)) return { ok: false, error: "Bu tercih zaten paylaşıldı" };
  try {
    const r = await sendPhoto(cfg.token, cfg.chat, await renderManualImage(a, p, n, o), manualCaption(a, p, n, o));
    if (!r.ok) return { ok: false, error: r.error ?? "gönderilemedi" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  list.push({
    id: a.match.id, key: p.key, league: a.match.league, home: a.match.home.name, away: a.match.away.name, kickoff: a.match.kickoff,
    label: `${p.market} · ${p.selection}`, odd: p.odd, fair: p.fair ?? 0, gap: p.gap ?? 0, line: false, at: new Date(now).toISOString(), note: n,
    src: o.src ?? (o.live ? "canli" : "elle"), live: o.live ? `canlı ${o.live.min}' ${o.live.hg}-${o.live.ag}` : undefined,
  });
  await setJSON(MANUAL_KEY, list.slice(-500));
  return { ok: true };
}

/** Maç önü elle paylaşım: analizdeki maç + bültendeki tercih */
export async function shareManual(analyses: Analysis[], matchId: string, key: string, note?: string, o: ShareOpts = {}, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const a = analyses.find((x) => x.match.id === matchId);
  if (!a) return { ok: false, error: "Maç bulunamadı" };
  if (Date.parse(a.match.kickoff) <= now) return { ok: false, error: "Maç başlamış; canlı maçlar için arama sonucundaki 🔴 Canlı maçı seç" };
  const p = (await pickOptions(a, now)).find((x) => x.key === key);
  if (!p) return { ok: false, error: "Bu tercih bültende artık yok" };
  return sendManual(a, p, note, o, now);
}

/* ------------------------------------------------------------ canlı maçlar (iddaa canlı bülten) */

export interface LiveEv {
  iddaaId: number;
  home: string;
  away: string;
  kickoff: string;
  min: number;
  hg: number;
  ag: number;
}
const LIVE_BASE = "https://sportsbookv2.iddaa.com/sportsbook";

/** iddaa'da şu an oynanan futbol maçları (dakika ve skorla) */
export async function liveEvents(): Promise<LiveEv[]> {
  const f = await cachedFetch("iddaa-live-program.json", "iddaa canlı program", `${LIVE_BASE}/events?st=1&type=1&version=0`, 30_000);
  const d = (JSON.parse(f.text) as { data?: { events?: { i?: number; hn?: string; an?: string; d?: number; sid?: number; s?: number }[]; sc?: Record<string, { min?: number; ht?: { c?: number }; at?: { c?: number } }> } }).data;
  return (d?.events ?? [])
    .filter((e) => e.sid === 1 && e.s === 1 && e.i && e.hn && e.an && e.d)
    .map((e) => {
      const sc = d?.sc?.[String(e.i)];
      return { iddaaId: e.i!, home: e.hn!, away: e.an!, kickoff: new Date(e.d! * 1000).toISOString(), min: sc?.min ?? 0, hg: sc?.ht?.c ?? 0, ag: sc?.at?.c ?? 0 };
    });
}

export function searchLive(list: LiveEv[], q: string): LiveEv[] {
  const words = norm(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  return list.filter((e) => words.every((w) => norm(`${e.home} ${e.away}`).includes(w))).slice(0, 20);
}

/** Canlı maç için sahte analiz kaydı (paylaşım ve sonuçlandırma için yeterli alanlar) */
export function liveAnalysis(e: LiveEv): Analysis {
  return { match: { id: `live-${e.iddaaId}`, league: "Canlı", kickoff: e.kickoff, home: { name: e.home }, away: { name: e.away }, iddaa: [] } } as unknown as Analysis;
}

/** Canlı pazarlar → bizim seçenek anahtarları: 4 MS · 129 çifte şans · 14 MS A/Ü · 63 İY A/Ü · 131 KG */
export function mapLiveOptions(json: unknown, e: LiveEv): PickOption[] {
  const markets = (json as { data?: { m?: { st?: number; sov?: string | number | null; o?: { n?: string; odd?: number }[] }[] } })?.data?.m ?? [];
  const keys: { key: string; odd: number }[] = [];
  const put = (key: string, odd?: number) => {
    if (odd && odd > 1.01 && !keys.some((k) => k.key === key)) keys.push({ key, odd });
  };
  for (const m of markets) {
    const o = (name: string) => m.o?.find((x) => x.n === name)?.odd;
    const L = m.sov == null ? null : Number(m.sov);
    if (m.st === 4) (["1", "0", "2"] as const).forEach((n) => put(`1x2:${n === "0" ? "X" : n}`, o(n)));
    else if (m.st === 129) {
      put("dc:1X", o("1 ve 0"));
      put("dc:12", o("1 ve 2"));
      put("dc:X2", o("0 ve 2"));
    } else if ((m.st === 14 || m.st === 63) && L !== null && L % 1 === 0.5) {
      const pre = m.st === 14 ? "ou" : "htou";
      put(`${pre}:${L}:o`, o("Üst"));
      put(`${pre}:${L}:u`, o("Alt"));
    } else if (m.st === 131) {
      put("btts:y", o("Var"));
      put("btts:n", o("Yok"));
    }
  }
  const out: PickOption[] = [];
  for (const k of keys) {
    try {
      const d = describe(k.key, e.home, e.away);
      out.push({ key: k.key, category: d.category, market: d.market, selection: d.selection, odd: k.odd });
    } catch {
      /* tanınmayan */
    }
  }
  return out;
}

export async function liveOptions(e: LiveEv): Promise<PickOption[]> {
  const f = await cachedFetch(`iddaa-live-${e.iddaaId}.json`, "iddaa canlı oran", `${LIVE_BASE}/event/${e.iddaaId}`, 30_000);
  return mapLiveOptions(JSON.parse(f.text), e);
}

/** Canlı elle paylaşım: o anki canlı oran ve skorla */
export async function shareLiveManual(iddaaId: number, key: string, note?: string, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const e = (await liveEvents()).find((x) => x.iddaaId === iddaaId);
  if (!e) return { ok: false, error: "Maç artık canlı bültende yok" };
  const p = (await liveOptions(e)).find((x) => x.key === key);
  if (!p) return { ok: false, error: "Bu canlı oran şu an kapalı" };
  return sendManual(liveAnalysis(e), p, note, { live: { min: e.min, hg: e.hg, ag: e.ag } }, now);
}

/** Biten elle paylaşımları sonuçlandırır ve sonucu kanala gönderir */
export async function postManualResults(now = Date.now(), max = 3): Promise<number | string> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return "Telegram ayarlı değil";
  const list = (await settleList(MANUAL_KEY, now, 20_000)) as ManualShared[];
  const ready = list.filter((p) => typeof p.won === "boolean" && !p.resultSentAt).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let sent = 0;
  for (const p of ready) {
    if (sent >= max) break;
    try {
      const r = await sendPhoto(
        cfg.token,
        cfg.chat,
        await renderGapResult(p, "manual"),
        [
          `${p.won ? "✅ <b>KAZANDI</b>" : "❌ <b>KAYBETTİ</b>"} · ${esc(p.label)} @ ${p.odd.toFixed(2)}`,
          `${esc(p.home)} <b>${p.res?.hg}-${p.res?.ag}</b> ${esc(p.away)}${statLine(p) ? ` · ${statLine(p)}` : ""}`,
          `<i>${p.src === "canli" ? "Canlı tercih" : p.src === "dusen" || p.src === "donus-dusen" ? "Düşen oran" : "Günün tercihi"} · ${esc(p.league)}</i>`,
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
  if (sent) await saveMerged(list, MANUAL_KEY);
  return sent;
}
