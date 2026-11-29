import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { FAMILIES, gapsFor } from "./oddsGap";
import { loadIddaaOpen } from "./openOdds";
import type { AfOdds, Lines } from "./providers/apiFootball";
import { openingOdds, openingOddsCached, releaseHistLock, takeHistLock } from "./providers/oddsPapi";
import { C, div, loadFonts, sendPhoto, telegramConfig } from "./telegram";
import { loadGapShared, settleList, type GapShared } from "./tgGap";
import { trDate } from "./tracking";
import type { Analysis, OddsLine } from "./types";

/**
 * Açılış çizgi açığı: iddaa'nın bir pazarı açtığı ana çizgi ile yurt dışının (Pinnacle) aynı pazarı açtığı ana çizgi
 * arasındaki fark. Ör. iddaa korneri 10.5'ten, Pinnacle 12.5'ten açtıysa: iddaa 10.5 Üst, yurt dışına göre çok kolay.
 * Ana çizgi: Alt ile Üst oranının birbirine en yakın olduğu (ihtimali %50'ye en yakın) çizgi.
 */

export interface MainLine {
  line: number;
  o: number;
  u: number;
  /** Üst ihtimali (marjsız) */
  p: number;
}

export interface OpenLineGap extends GapShared {
  fam: string;
  what: string;
  side: "Üst" | "Alt";
  /** iddaa açılış ana çizgisi ve yurt dışı açılış ana çizgisi */
  iddaaOpen: MainLine & { at: string };
  foreignOpen: MainLine & { at: string };
  /** yurt dışı − iddaa (çizgi sayısı) */
  diff: number;
  pForeign: number;
  /** Son kontrol: iddaa ve yurt dışı şu anki ana çizgileri; iddaa'nın açılış çizgisi hâlâ bültende mi */
  now?: { iddaa?: MainLine; foreign?: MainLine; odd?: number; fair?: number; gap?: number; at: string };
}

export const OL_KEY = "gap:openline:v1";
const SEEN_KEY = "gap:openline:seen:v1";
/** En az bu kadar çizgi fark (1 = ör. 10.5 ↔ 11.5) */
export const OL_MIN_DIFF = 1;
/** iddaa'nın açılış oranı yurt dışı adil oranından en az bu kadar yüksek olmalı */
export const OL_MIN_GAP = 0;
/** Ana çizgi sayılması için Üst ihtimali bu aralıkta olmalı (dengeli çizgi) */
const BAL = [0.33, 0.67] as const;

const devig2 = (o: number, u: number) => 1 / o / (1 / o + 1 / u);
const balanced = (m: MainLine | null): m is MainLine => !!m && m.p >= BAL[0] && m.p <= BAL[1];

/** iddaa satırlarından bir pazarın ana çizgisi */
export function iddaaMain(lines: OddsLine[] | Record<string, number>, fam: string): MainLine | null {
  const arr = Array.isArray(lines) ? lines.map((l) => [l.key, l.odd] as const) : Object.entries(lines);
  const by = new Map<string, { o?: number; u?: number }>();
  for (const [k, odd] of arr) {
    const [mk, L, s] = k.split(":");
    if (mk !== fam || (s !== "o" && s !== "u")) continue;
    const e = by.get(L) ?? {};
    e[s] = odd;
    by.set(L, e);
  }
  let best: MainLine | null = null;
  for (const [L, e] of by) {
    if (!e.o || !e.u) continue;
    const p = devig2(e.o, e.u);
    if (!best || Math.abs(p - 0.5) < Math.abs(best.p - 0.5)) best = { line: Number(L), o: e.o, u: e.u, p };
  }
  return best;
}

/** Yurt dışı çizgilerinden ana çizgi */
export function foreignMain(lines: Lines | undefined): MainLine | null {
  let best: MainLine | null = null;
  for (const [L, [o, u]] of Object.entries(lines ?? {})) {
    if (!(o > 1 && u > 1)) continue;
    const p = devig2(o, u);
    if (!best || Math.abs(p - 0.5) < Math.abs(best.p - 0.5)) best = { line: Number(L), o, u, p };
  }
  return best;
}

/** Bir maçın açılış çizgi açıkları (saf hesap; test edilebilir) */
export type OpenLineCand = Omit<OpenLineGap, "at" | "iddaaOpen" | "foreignOpen"> & { io: MainLine; fo: MainLine };
export function openLineGapsFor(a: Analysis, iddaaOpen: Record<string, number>, foreign: AfOdds): OpenLineCand[] {
  const out: OpenLineCand[] = [];
  const m = a.match;
  const lines: OddsLine[] = Object.entries(iddaaOpen).map(([key, odd]) => ({ key, odd }) as OddsLine);
  const rows = gapsFor({ ...a, match: { ...m, iddaa: lines, iddaaStat: undefined } }, foreign)?.rows ?? [];
  for (const [fam, f] of Object.entries(FAMILIES)) {
    const io = iddaaMain(iddaaOpen, fam);
    const fo = foreignMain(foreign[f.af] as Lines | undefined);
    if (!balanced(io) || !balanced(fo)) continue;
    const diff = fo.line - io.line;
    if (Math.abs(diff) < OL_MIN_DIFF) continue;
    const side = diff > 0 ? "Üst" : "Alt";
    const key = Object.keys(iddaaOpen).find((k) => {
      const [mk, L, s] = k.split(":");
      return mk === fam && Number(L) === io.line && s === (side === "Üst" ? "o" : "u");
    });
    const row = key ? rows.find((r) => r.key === key) : undefined;
    // çizgi farkı tek başına yetmez: beklenen toplam iki çizginin arasındaysa oran yine eksi kalır
    if (!key || !row || row.gap < OL_MIN_GAP) continue;
    out.push({
      id: m.id, key, league: m.league, home: m.home.name, away: m.away.name, kickoff: m.kickoff,
      label: `${row.market} · ${row.selection}`, odd: row.odd, fair: row.fairOdd, gap: row.gap, line: true, book: row.book ?? "Pinnacle",
      fam, what: f.what(m.home.name, m.away.name), side, diff, pForeign: row.pForeign, io, fo,
    });
  }
  return out;
}

export const loadOpenLineGaps = async () => (await getJSON<OpenLineGap[]>(OL_KEY).catch(() => null)) ?? [];

/** Kayıtlıları en güncel kayıtla birleştirip kaydet (bu arada yazılan sonuçlar kaybolmasın) */
async function saveOl(list: OpenLineGap[]) {
  const latest = await loadOpenLineGaps();
  const res = new Map(latest.filter((p) => typeof p.won === "boolean" || p.res).map((p) => [`${p.id}|${p.key}`, p]));
  for (const p of list) {
    const l = res.get(`${p.id}|${p.key}`);
    if (l && typeof p.won !== "boolean") {
      p.won = l.won;
      p.res = l.res;
    }
  }
  await setJSON(OL_KEY, list.slice(-2000));
}

/**
 * Yaklaşan maçları açılış çizgisine göre tarar (geçmiş oranlar: kotadan yemez, 5 sn kuralı; çalışma başına en çok maxCalls yeni maç),
 * kayıtlıların şimdiki durumunu günceller.
 */
export async function scanOpenLineGaps(analyses: Analysis[], now = Date.now(), maxCalls = 8): Promise<{ yeni: number; tarandi: number }> {
  if (!getStore()) return { yeni: 0, tarandi: 0 };
  const afFor = await foreignOddsLookup(now);
  const soon = analyses
    .filter((a) => {
      const t = Date.parse(a.match.kickoff);
      return t > now + 10 * 60_000 && t <= now + 48 * 3600_000;
    })
    .sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff));
  const list = await loadOpenLineGaps();
  const iso = new Date(now).toISOString();
  let changed = false;

  // 1) kayıtlıların şimdiki durumu (başlamamış tüm maçlar)
  const byId = new Map(analyses.filter((a) => Date.parse(a.match.kickoff) > now).map((a) => [a.match.id, a]));
  for (const p of list) {
    const a = byId.get(p.id);
    if (!a) continue;
    const af = afFor(a);
    const cur = [...a.match.iddaa, ...(a.match.iddaaStat ?? [])];
    const row = af ? gapsFor(a, af)?.rows.find((r) => r.key === p.key) : undefined;
    const f = FAMILIES[p.fam];
    p.now = {
      iddaa: iddaaMain(cur, p.fam) ?? undefined,
      foreign: (af && foreignMain(af[f.af] as Lines | undefined)) || undefined,
      odd: cur.find((l) => l.key === p.key)?.odd,
      fair: row?.fairOdd,
      gap: row?.gap,
      at: iso,
    };
    changed = true;
  }
  // geçmiş oran çekimi uzun sürebilir: şimdiki durum hemen kaydedilir (süre dolarsa kaybolmasın)
  if (changed) {
    await saveOl(list);
    changed = false;
  }

  // 2) yeni maçlar: açılış oranlarıyla karşılaştır
  // taranan maçlar: zaman + o anki iddaa açılış seçeneği sayısı (sonradan kart vb. çizgiler gelirse yeniden taranır)
  const seen = (await getJSON<Record<string, { t: number; n: number }>>(SEEN_KEY).catch(() => null)) ?? {};
  for (const [k, v] of Object.entries(seen)) if (typeof v !== "object" || v.t < now - 3 * 86400_000) delete seen[k];
  const have = new Set(list.map((p) => `${p.id}|${p.key}`));
  let yeni = 0,
    tarandi = 0;
  const opens = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
  for (const d of new Set(soon.map((a) => trDate(Date.parse(a.match.kickoff))))) opens.set(d, await loadIddaaOpen(d));
  const ioOf = (a: Analysis) => opens.get(trDate(Date.parse(a.match.kickoff)))?.[a.match.id];
  const todo = soon.filter((a) => {
    const io = ioOf(a);
    return io && (!seen[a.match.id] || Object.keys(io.l).length > seen[a.match.id].n);
  });
  if (todo.length && (await takeHistLock())) {
    try {
      let calls = 0;
      for (const a of todo) {
        const af = afFor(a);
        const fid = af && String(af.id).startsWith("id") ? String(af.id) : null;
        if (!fid) continue; // yurt dışı maçı henüz eşleşmedi: sonra yine bakılır
        const io = ioOf(a)!;
        // önbellekte varsa geçmiş oran isteği yapılmaz
        const cached = await openingOddsCached(fid);
        if (cached === undefined) {
          if (calls >= maxCalls) continue;
          if (calls > 0) await new Promise((r) => setTimeout(r, 5200));
          calls++;
        }
        const pin = cached !== undefined ? cached : await openingOdds(fid).catch(() => null);
        seen[a.match.id] = { t: now, n: Object.keys(io.l).length };
        tarandi++;
        if (!pin) continue;
        for (const g of openLineGapsFor(a, io.l, pin.odds)) {
          if (have.has(`${g.id}|${g.key}`)) continue;
          have.add(`${g.id}|${g.key}`);
          const { io: im, fo, ...rest } = g;
          list.push({ ...rest, at: iso, iddaaOpen: { ...im, at: io.k?.[g.key] ?? io.at }, foreignOpen: { ...fo, at: pin.at } });
          yeni++;
          changed = true;
        }
      }
    } finally {
      await releaseHistLock();
    }
    await setJSON(SEEN_KEY, seen).catch(() => {});
  }
  if (changed) await saveOl(list);
  return { yeni, tarandi };
}

export const settleOpenLineGaps = (now = Date.now(), budgetMs = 8000) => settleList(OL_KEY, now, budgetMs) as Promise<OpenLineGap[]>;

/* ------------------------------------------------------------ kanal kartı */

const fl = (x: number) => x.toFixed(1).replace(".", ",");
const sign = (g: number) => `${g >= 0 ? "+" : "−"}%${Math.abs(g * 100).toFixed(1).replace(".", ",")}`;
const hm = (iso: string) =>
  new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function lineBox(title: string, sub: string, m: MainLine, color: string) {
  return div(
    { flexDirection: "column", alignItems: "center", flex: 1, padding: "20px 16px", background: C.card, borderRadius: 24, border: `3px solid ${color}` },
    div({ fontSize: 28, color: C.muted }, title),
    div({ fontSize: 22, color: C.muted, marginTop: 2 }, sub),
    div({ fontSize: 88, fontWeight: 700, color, marginTop: 6 }, fl(m.line)),
    div({ fontSize: 24, color: C.text, marginTop: 4 }, `Üst ${m.o.toFixed(2)} · Alt ${m.u.toFixed(2)}`),
  );
}

export function openLineCard(p: OpenLineGap) {
  const time = new Date(p.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
  const n = Math.abs(p.diff);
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
    div({ fontSize: 56, fontWeight: 700, color: C.good, marginTop: 28 }, "AÇILIŞ ÇİZGİ AÇIĞI"),
    div({ fontSize: 28, color: C.muted, marginTop: 12 }, p.league),
    div(
      { alignItems: "center", justifyContent: "space-between", marginTop: 8 },
      div({ fontSize: 46, fontWeight: 700, flex: 1 }, p.home),
      div({ fontSize: 30, fontWeight: 700, padding: "0 24px", color: C.muted }, "vs"),
      div({ fontSize: 46, fontWeight: 700, flex: 1, justifyContent: "flex-end", textAlign: "right" }, p.away),
    ),
    div({ fontSize: 32, fontWeight: 700, marginTop: 22 }, `${p.what[0].toUpperCase()}${p.what.slice(1)} · açılış çizgileri`),
    div(
      { marginTop: 14, gap: 24 },
      lineBox("iddaa açtı", hm(p.iddaaOpen.at), p.iddaaOpen, C.gold),
      lineBox(`${p.book ?? "Pinnacle"} açtı`, hm(p.foreignOpen.at), p.foreignOpen, "#38bdf8"),
    ),
    div(
      { flexDirection: "column", marginTop: 24, padding: "22px 30px", borderRadius: 24, background: "rgba(34,196,147,0.12)", border: `3px solid ${C.good}` },
      div({ fontSize: 28, color: C.muted }, `${n} çizgi fark · yurt dışına göre tutma ihtimali %${Math.round(p.pForeign * 100)}`),
      div({ fontSize: 52, fontWeight: 700, marginTop: 4 }, `${p.label.split(" · ").pop()} @ ${p.odd.toFixed(2)}`),
      div({ fontSize: 26, color: C.text, marginTop: 6 }, `${p.book ?? "Pinnacle"} adil oranı ${p.fair.toFixed(2)} · açık ${sign(p.gap)}`),
    ),
    div({ fontSize: 26, color: C.text, marginTop: 18 }, `Oran nerede: iddaa · Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde`),
    div({ flex: 1 }),
    div({ fontSize: 22, color: C.muted, justifyContent: "space-between" }, div({}, "18+ · Bilgi amaçlıdır."), div({}, "goleo VIP")),
  );
}

export async function renderOpenLineImage(p: OpenLineGap): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(openLineCard(p), { width: 1200, height: 1000, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function openLineCaption(p: OpenLineGap): string {
  const time = new Date(p.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return [
    `📏 <b>AÇILIŞ ÇİZGİ AÇIĞI</b> · ${time} · ${esc(p.league)}`,
    `<b>${esc(p.home)} – ${esc(p.away)}</b>`,
    ``,
    `iddaa ${esc(p.what)} çizgisini <b>${fl(p.iddaaOpen.line)}</b>'ten açtı, ${esc(p.book ?? "Pinnacle")} <b>${fl(p.foreignOpen.line)}</b>'ten (${Math.abs(p.diff)} çizgi fark).`,
    `🎯 <b>${esc(p.label)}</b> @ <b>${p.odd.toFixed(2)}</b>`,
    `🌍 ${esc(p.book ?? "Pinnacle")} adil oranı ${p.fair.toFixed(2)} · Açık <b>${sign(p.gap)}</b> · tutma ihtimali %${Math.round(p.pForeign * 100)}`,
    `🏷️ Oran: <b>iddaa</b> (Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı)`,
    ``,
    `<i>18+ · Bilgi amaçlıdır.</i>`,
  ].join("\n");
}

/**
 * Admin: açılış çizgi açığını kanalda paylaş. Paylaşım kaydına eklenir, maç bitince sonucu otomatik gider.
 * iddaa'nın açılış çizgisi bültenden kalktıysa paylaşılmaz (oynanamaz).
 */
export async function shareOpenLineNow(matchId: string, key: string, analyses: Analysis[], now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const store = getStore();
  const cfg = telegramConfig();
  if (!store || !cfg) return { ok: false, error: "Telegram ya da veritabanı ayarlı değil" };
  const p = (await loadOpenLineGaps()).find((x) => x.id === matchId && x.key === key);
  if (!p) return { ok: false, error: "Kayıt bulunamadı" };
  if (Date.parse(p.kickoff) <= now) return { ok: false, error: "Maç başlamış" };
  const a = analyses.find((x) => x.match.id === matchId);
  const curOdd = a ? [...a.match.iddaa, ...(a.match.iddaaStat ?? [])].find((l) => l.key === key)?.odd : undefined;
  if (!curOdd) return { ok: false, error: "iddaa bu çizgiyi artık vermiyor" };
  const sk = `tg:gap:${matchId}:${key}`;
  if (!(await store.setNX(sk, new Date(now).toISOString()).catch(() => false))) return { ok: false, error: "Bu tercih zaten paylaşıldı" };
  const shown: OpenLineGap = { ...p, odd: curOdd, gap: curOdd / p.fair - 1, ...(p.now?.fair ? { fair: p.now.fair, gap: curOdd / p.now.fair - 1 } : {}) };
  try {
    const r = await sendPhoto(cfg.token, cfg.chat, await renderOpenLineImage(shown), openLineCaption(shown));
    if (!r.ok) throw new Error(r.error ?? "gönderilemedi");
  } catch (e) {
    await store.reset(sk).catch(() => {});
    return { ok: false, error: (e as Error).message };
  }
  const list = await loadGapShared();
  list.push({
    id: p.id, key: p.key, league: p.league, home: p.home, away: p.away, kickoff: p.kickoff, label: p.label,
    odd: shown.odd, fair: shown.fair, gap: shown.gap, line: true, book: p.book, at: new Date(now).toISOString(),
  });
  await setJSON("tg:gapShared:v1", list.slice(-500));
  return { ok: true };
}
