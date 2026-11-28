import { getStore } from "./auth/store";
import { GROUP_LABEL, loadDonusDay, selectDay, type DonusGroup, type DonusPick } from "./donus";
import { C, div, loadFonts, sendPhoto, telegramConfig } from "./telegram";
import { trDate } from "./tracking";
import type { Analysis } from "./types";

/**
 * "DÖNÜŞ BEKLİYORUZ": Dönüş sekmesinin günlük İY/MS tahminlerini (başlamamış olanlar) tek görselde kanala gönderir.
 * Admin düğmesiyle elle; aynı gün en fazla bir kez (kilit).
 */

const time = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
const pc = (x: number) => `%${(x * 100).toFixed(1).replace(".", ",")}`;
const short = (n: string) => (n.length > 18 ? n.slice(0, 17) + "…" : n);

function row(p: DonusPick) {
  return div(
    { alignItems: "center", padding: "14px 22px", marginTop: 10, background: C.card, border: `2px solid ${C.line}`, borderRadius: 20 },
    div({ width: 110, fontSize: 30, fontWeight: 700, color: C.gold }, time(p.kickoff)),
    div(
      { flexDirection: "column", flex: 1 },
      div({ fontSize: 30, fontWeight: 700 }, `${short(p.home)} – ${short(p.away)}`),
      div({ fontSize: 21, color: C.muted, marginTop: 2 }, p.league),
    ),
    div({ fontSize: 46, fontWeight: 700, color: "#38bdf8", width: 120, justifyContent: "center" }, p.outcome),
    div(
      { flexDirection: "column", alignItems: "flex-end", width: 150 },
      div({ fontSize: 40, fontWeight: 700, color: p.odd ? C.gold : C.muted }, p.odd ? p.odd.toFixed(2) : "—"),
      div({ fontSize: 20, color: C.muted }, `olasılık ${pc(p.prob)}`),
    ),
  );
}

export function donusCard(picks: DonusPick[], dateLabel: string) {
  const groups = (["ters", "beraber"] as DonusGroup[]).map((g) => ({ g, list: picks.filter((p) => p.group === g) })).filter((x) => x.list.length);
  return div(
    { width: "100%", height: "100%", flexDirection: "column", background: `linear-gradient(160deg, ${C.bg} 0%, #1a1240 100%)`, color: C.text, fontFamily: "Inter", padding: "46px 54px" },
    div(
      { alignItems: "center", justifyContent: "space-between" },
      div(
        { alignItems: "center" },
        div({ width: 62, height: 62, borderRadius: 16, background: `linear-gradient(135deg, ${C.accent}, #38bdf8)`, alignItems: "center", justifyContent: "center", fontSize: 36, fontWeight: 700 }, "G"),
        div({ fontSize: 38, fontWeight: 700, marginLeft: 16 }, "goleo"),
        div({ fontSize: 24, fontWeight: 700, background: C.gold, color: "#1a1240", borderRadius: 10, padding: "4px 12px", marginLeft: 10 }, "VIP"),
      ),
      div({ fontSize: 28, fontWeight: 700, color: C.muted }, dateLabel),
    ),
    div({ fontSize: 76, fontWeight: 700, marginTop: 26, color: "#38bdf8", lineHeight: 1.15 }, "DÖNÜŞ BEKLİYORUZ"),
    div({ fontSize: 26, color: C.muted, marginTop: 14 }, "İlk yarı / maç sonu · bugün dönüş ihtimali en yüksek maçlar"),
    ...groups.flatMap(({ g, list }) => [
      div({ fontSize: 26, fontWeight: 700, color: g === "ters" ? "#ff8a96" : C.gold, marginTop: 24, letterSpacing: 1 }, GROUP_LABEL[g].toUpperCase()),
      ...list.map(row),
    ]),
    div({ flex: 1 }),
    div(
      { fontSize: 21, color: C.muted, justifyContent: "space-between", marginTop: 20 },
      div({}, "Yüksek oranlı, düşük olasılıklı tahminler · 18+ · Bilgi amaçlıdır."),
      div({ color: "#38bdf8" }, "@goleoresmi"),
    ),
  );
}

async function render(picks: DonusPick[], dateLabel: string): Promise<Buffer> {
  const { ImageResponse } = await import("next/og");
  const groupsN = new Set(picks.map((p) => p.group)).size;
  const height = 350 + picks.length * 106 + groupsN * 56 + 60;
  const res = new ImageResponse(donusCard(picks, dateLabel), { width: 1200, height, fonts: await loadFonts() });
  return Buffer.from(await res.arrayBuffer());
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Bugünün başlamamış dönüş tahminleri */
export async function todayDonus(analyses: Analysis[], now = Date.now()): Promise<DonusPick[]> {
  const date = trDate(now);
  const picks = await selectDay(analyses, date, now, await loadDonusDay(date));
  return picks.filter((p) => Date.parse(p.kickoff) > now).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

export async function shareDonusNow(analyses: Analysis[], now = Date.now()): Promise<{ ok: boolean; error?: string; n?: number }> {
  const cfg = telegramConfig();
  const store = getStore();
  if (!cfg || !store) return { ok: false, error: "Telegram ayarlı değil" };
  const picks = await todayDonus(analyses, now);
  if (!picks.length) return { ok: false, error: "Bugün başlamamış dönüş tahmini yok" };
  const date = trDate(now);
  const lock = `tg:donus:${date}`;
  if (!(await store.setNX(lock, new Date(now).toISOString()).catch(() => false))) return { ok: false, error: "Bugünün dönüş listesi zaten paylaşıldı" };
  const label = new Date(now).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "numeric", month: "long", weekday: "long" });
  const caption = [
    `🔄 <b>DÖNÜŞ BEKLİYORUZ</b> · ${label}`,
    ``,
    ...picks.map((p) => `${time(p.kickoff)} · ${esc(p.home)} – ${esc(p.away)} · <b>${p.outcome}</b>${p.odd ? ` @ ${p.odd.toFixed(2)}` : ""}`),
    ``,
    `<i>İY/MS dönüşleri yüksek oranlı, düşük olasılıklı tahminlerdir. 18+ · Bilgi amaçlıdır.</i>`,
  ].join("\n");
  try {
    const r = await sendPhoto(cfg.token, cfg.chat, await render(picks, label), caption.slice(0, 1024));
    if (!r.ok) {
      await store.reset(lock).catch(() => {});
      return { ok: false, error: r.error };
    }
  } catch (e) {
    await store.reset(lock).catch(() => {});
    return { ok: false, error: (e as Error).message };
  }
  return { ok: true, n: picks.length };
}

export async function donusShared(now = Date.now()): Promise<boolean> {
  return !!(await getStore()?.get(`tg:donus:${trDate(now)}`).catch(() => null));
}

export { render as renderDonusImage };
