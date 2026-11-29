import { getJSON, getStore, setJSON } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { describe } from "./markets";
import { gapsFor } from "./oddsGap";
import { C, div, loadFonts, sendPhoto, telegramConfig } from "./telegram";
import { renderGapResult, saveMerged, settleList, statLine, type GapShared } from "./tgGap";
import type { Analysis } from "./types";

/**
 * Admin elle paylaşım: lig / takım / karşılaşma aranır, iddaa bülteninden tercih seçilir, görselli ve yazılı kanala gider.
 * Paylaşılanlar kaydedilir; maç bitince sonuçlanır ve sonucu kanala gönderilir.
 */

export const MANUAL_KEY = "tg:manual:v1";
export interface ManualShared extends GapShared {
  note?: string;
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

export function manualCard(a: Analysis, p: PickOption, note?: string) {
  const time = new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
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
      div({ fontSize: 28, fontWeight: 700, color: C.muted }, time),
    ),
    div({ fontSize: 56, fontWeight: 700, color: C.gold, marginTop: 30 }, "GÜNÜN TERCİHİ"),
    div({ fontSize: 28, color: C.muted, marginTop: 14 }, a.match.league),
    div(
      { alignItems: "center", justifyContent: "space-between", marginTop: 10 },
      div({ fontSize: 50, fontWeight: 700, flex: 1 }, a.match.home.name),
      div({ fontSize: 32, fontWeight: 700, padding: "0 26px", color: C.muted }, "vs"),
      div({ fontSize: 50, fontWeight: 700, flex: 1, justifyContent: "flex-end", textAlign: "right" }, a.match.away.name),
    ),
    div(
      { marginTop: 30, padding: "26px 34px", borderRadius: 26, background: "rgba(124,92,255,0.14)", border: `3px solid ${C.accent}`, alignItems: "center", justifyContent: "space-between" },
      div({ flexDirection: "column" }, div({ fontSize: 30, color: C.muted }, p.market), div({ fontSize: 62, fontWeight: 700, marginTop: 6 }, p.selection)),
      div({ flexDirection: "column", alignItems: "flex-end" }, div({ fontSize: 26, color: C.muted }, "iddaa oranı"), div({ fontSize: 86, fontWeight: 700, color: C.gold }, p.odd.toFixed(2))),
    ),
    p.fair && p.gap !== undefined && p.gap >= 0
      ? div({ fontSize: 28, marginTop: 20, color: C.text }, `Pinnacle adil oranı ${p.fair.toFixed(2)} · ${p.gap >= 0 ? "oran açığı" : "fark"} ${sign(p.gap)}`)
      : div({}),
    note ? div({ fontSize: 30, marginTop: 20, color: C.text, lineHeight: 1.35 }, note.slice(0, 220)) : div({}),
    div({ flex: 1 }),
    div({ fontSize: 24, color: C.muted }, "Oran: iddaa · Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı"),
    div({ fontSize: 22, color: C.muted, justifyContent: "space-between", marginTop: 10 }, div({}, "18+ · Bilgi amaçlıdır."), div({}, "goleo VIP · @goleoresmi")),
  );
}

export async function renderManualImage(a: Analysis, p: PickOption, note?: string): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const res = new ImageResponse(manualCard(a, p, note), { width: 1200, height: 900, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function manualCaption(a: Analysis, p: PickOption, note?: string): string {
  const time = new Date(a.match.kickoff).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return [
    `⭐ <b>GÜNÜN TERCİHİ</b> · ${time} · ${esc(a.match.league)}`,
    `<b>${esc(a.match.home.name)} – ${esc(a.match.away.name)}</b>`,
    ``,
    `🎯 <b>${esc(p.market)} · ${esc(p.selection)}</b> @ <b>${p.odd.toFixed(2)}</b>`,
    p.fair && p.gap !== undefined && p.gap >= 0 ? `🌍 Pinnacle adil oranı ${p.fair.toFixed(2)} · ${p.gap >= 0 ? "oran açığı" : "fark"} ${sign(p.gap)}` : "",
    note ? `\n📝 ${esc(note)}` : "",
    `🏷️ Oran: <b>iddaa</b> (Nesine, Misli, Bilyoner, Oley ve tüm iddaa sitelerinde aynı)`,
    ``,
    `<i>18+ · Bilgi amaçlıdır.</i>`,
  ]
    .filter((x) => x !== "")
    .join("\n")
    .replace("\n\n\n", "\n\n");
}

export const loadManual = async () => (await getJSON<ManualShared[]>(MANUAL_KEY).catch(() => null)) ?? [];

/** Seçilen tercihi kanala gönderir ve kaydeder */
export async function shareManual(analyses: Analysis[], matchId: string, key: string, note?: string, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return { ok: false, error: "Telegram ya da veritabanı ayarlı değil" };
  const a = analyses.find((x) => x.match.id === matchId);
  if (!a) return { ok: false, error: "Maç bulunamadı" };
  if (Date.parse(a.match.kickoff) <= now) return { ok: false, error: "Maç başlamış" };
  const p = (await pickOptions(a, now)).find((x) => x.key === key);
  if (!p) return { ok: false, error: "Bu tercih bültende artık yok" };
  const n = note?.trim() || undefined;
  try {
    const r = await sendPhoto(cfg.token, cfg.chat, await renderManualImage(a, p, n), manualCaption(a, p, n));
    if (!r.ok) return { ok: false, error: r.error ?? "gönderilemedi" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const list = await loadManual();
  list.push({
    id: a.match.id, key, league: a.match.league, home: a.match.home.name, away: a.match.away.name, kickoff: a.match.kickoff,
    label: `${p.market} · ${p.selection}`, odd: p.odd, fair: p.fair ?? 0, gap: p.gap ?? 0, line: false, at: new Date(now).toISOString(), note: n,
  });
  await setJSON(MANUAL_KEY, list.slice(-500));
  return { ok: true };
}

/** Biten elle paylaşımları sonuçlandırır ve sonucu kanala gönderir */
export async function postManualResults(now = Date.now(), max = 3): Promise<number | string> {
  const cfg = telegramConfig();
  if (!cfg || !getStore()) return "Telegram ayarlı değil";
  const list = (await settleList(MANUAL_KEY, now, 8000)) as ManualShared[];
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
          `<i>Günün tercihi · ${esc(p.league)}</i>`,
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
