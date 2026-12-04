import { loadAnalyses } from "../data";
import { foreignOddsLookup } from "../foreignOdds";
import { gapsFor, scanGaps } from "../oddsGap";
import { loadOpDay } from "../providers/oddsPapi";
import { liveEvents, pickOptions, searchLive, searchMatches, shareLiveManual, shareManual } from "../tgManual";
import { trDate } from "../tracking";
import { teamRecent } from "../providers/sportscore";
import { webAra } from "./web";
import type { KuponLeg } from "../kupon";
import type { Analysis } from "../types";
import { addNote, GROUP_LABEL, groupOf, learn, loadNotes, removeNote, saveKupons, settleKupons, type AsistanKupon } from "./memory";

/** Gemini'ye tanıtılan araçlar (function declarations) */
export const TOOL_DECLS = [
  {
    name: "kupon_yap",
    description:
      "Yurt dışı (Pinnacle) oranına göre tutma ihtimali en yüksek tercihlerden kupon yapar. Öğrenme katsayıları ve kullanıcının notlarındaki dışlamalar uygulanır. Sonucu kullanıcıya göstermeden önce bu aracı çağır; oran uydurma.",
    parameters: {
      type: "object",
      properties: {
        adet: { type: "integer", description: "Kaç kupon (1–3). Varsayılan 1." },
        mac_sayisi: { type: "integer", description: "Kupondaki maç sayısı (1–4). Varsayılan 2." },
        min_oran: { type: "number", description: "Kuponun en düşük toplam oranı. Varsayılan 1.90." },
        max_oran: { type: "number", description: "Kuponun en yüksek toplam oranı. Varsayılan 2.20." },
        gun: { type: "string", description: "'bugun' (varsayılan) ya da 'yarin'." },
        saat_sonra: { type: "string", description: "Yalnız bu saatten (TR, SS:DD) sonra başlayan maçlar, ör. '19:00'." },
        haric: { type: "array", items: { type: "string" }, description: "Dışlanacak tercih türleri: ms, cs, kg, ust, alt, iy, takim, korner, kart." },
        sadece: { type: "array", items: { type: "string" }, description: "Yalnız bu tercih türleri (aynı kodlar)." },
        lig: { type: "string", description: "Lig adında geçen kelime (ör. 'Süper Lig', 'Premier')." },
      },
    },
  },
  {
    name: "mac_ara",
    description: "Başlamamış ve canlı maçları takım ya da lig adına göre arar. Paylaşım ya da tercih sorularından önce maçı bunla bul.",
    parameters: { type: "object", properties: { sorgu: { type: "string", description: "Takım, lig ya da 'Beşiktaş Galatasaray' gibi karşılaşma." } }, required: ["sorgu"] },
  },
  {
    name: "secenekler",
    description: "Bir maçın iddaa'daki tercihleri ve oranları (anahtar, pazar, seçim, oran; varsa yurt dışı adil oranı). Paylaşmadan önce doğru anahtarı seçmek için kullan.",
    parameters: { type: "object", properties: { mac_id: { type: "string" } }, required: ["mac_id"] },
  },
  {
    name: "kanalda_paylas",
    description: "Seçilen maçı ve tercihi Telegram kanalında görselli paylaşır (sonucu maç bitince otomatik gider). Kullanıcı açıkça 'paylaş' dediğinde çağır.",
    parameters: {
      type: "object",
      properties: { mac_id: { type: "string" }, secenek: { type: "string", description: "secenekler aracındaki anahtar, ör. 'btts:y', 'ou:2.5:o', '1x2:1'." }, not: { type: "string", description: "Görselde çıkacak kısa not (isteğe bağlı)." } },
      required: ["mac_id", "secenek"],
    },
  },
  {
    name: "mac_sonucu",
    description: "Bir takımın son biten maçlarının skorlarını internetten (Google Arama) getirir. 'X maçı kaç kaç bitti', 'X dün ne yaptı' gibi sorular için.",
    parameters: { type: "object", properties: { takim: { type: "string", description: "Takım adı, ör. 'Göztepe'." } }, required: ["takim"] },
  },
  {
    name: "skor_tahmini",
    description: "Bir maçın sitedeki modele göre skor tahmini: en olası skorlar, gol beklentisi, 1/X/2, 2.5 üst ve karşılıklı gol ihtimali. Önce mac_ara ile maçı bul, mac_id ver.",
    parameters: { type: "object", properties: { mac_id: { type: "string" } }, required: ["mac_id"] },
  },
  { name: "karne", description: "Asistanın kuponlarının sonuçları ve tercih türlerine göre öğrendikleri.", parameters: { type: "object", properties: {} } },
  { name: "oran_aciklari", description: "Şu an iddaa'nın yurt dışından yüksek oran verdiği tercihler (oran açıkları).", parameters: { type: "object", properties: {} } },
  { name: "hafizaya_yaz", description: "Kullanıcının kalıcı tercihini ya da kuralını hafızaya kaydeder (ör. '1.5 Alt tercihlerini kuponlara koyma').", parameters: { type: "object", properties: { not: { type: "string" } }, required: ["not"] } },
  { name: "hafizadan_sil", description: "Hafızadaki bir notu numarasıyla siler (numara hafıza listesindeki sıra, 1'den başlar).", parameters: { type: "object", properties: { no: { type: "integer" } }, required: ["no"] } },
];

const tm = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const MAIN = /^(1x2|dc|btts|ou|htou|hou|aou|cor|hcor|acor|card):/;

type Args = Record<string, unknown>;
let ctx: { analyses: Analysis[] } | null = null;
async function analyses() {
  ctx ??= { analyses: (await loadAnalyses()).analyses };
  return ctx.analyses;
}

/** Kombinasyon: maç sayısı kadar farklı maçtan, toplam oran aralıkta, (ihtimal × öğrenme katsayısı) çarpımı en yüksek */
function best(c: (KuponLeg & { adj: number })[], n: number, min: number, max: number, used: Set<string>): KuponLeg[] | null {
  const top = c.filter((x) => !used.has(x.id)).sort((a, b) => b.adj - a.adj).slice(0, n <= 2 ? 160 : n === 3 ? 60 : 32);
  let bestSet: KuponLeg[] | null = null,
    bestP = -1;
  const rec = (start: number, pick: (KuponLeg & { adj: number })[], odd: number, p: number) => {
    if (odd > max) return;
    if (pick.length === n) {
      if (odd >= min && p > bestP) {
        bestP = p;
        bestSet = [...pick];
      }
      return;
    }
    for (let i = start; i < top.length; i++) {
      const x = top[i];
      if (pick.some((y) => y.id === x.id)) continue;
      pick.push(x);
      rec(i + 1, pick, odd * x.odd, p * x.adj);
      pick.pop();
    }
  };
  rec(0, [], 1, 1);
  return bestSet;
}

export async function runTool(name: string, a: Args, istek: string): Promise<unknown> {
  const now = Date.now();
  if (name === "kupon_yap") {
    const adet = Math.max(1, Math.min(3, Number(a.adet ?? 1)));
    const n = Math.max(1, Math.min(4, Number(a.mac_sayisi ?? 2)));
    const min = Number(a.min_oran ?? 1.9),
      max = Number(a.max_oran ?? Math.max(2.2, min * 1.15));
    const date = trDate(now + (a.gun === "yarin" ? 86400_000 : 0));
    const after = typeof a.saat_sonra === "string" && /^\d{1,2}:\d{2}$/.test(a.saat_sonra) ? a.saat_sonra.padStart(5, "0") : null;
    const haric = new Set((a.haric as string[] | undefined) ?? []);
    const sadece = new Set((a.sadece as string[] | undefined) ?? []);
    const lig = typeof a.lig === "string" ? a.lig.toLocaleLowerCase("tr") : "";
    const [list, afFor, op, stats] = [await analyses(), await foreignOddsLookup(now), await loadOpDay().catch(() => null), learn(await settleKupons(8000))];
    const legOdd = Math.pow(max, 1 / n) * 1.35;
    const cands: (KuponLeg & { adj: number })[] = [];
    for (const m of list) {
      const t = Date.parse(m.match.kickoff);
      if (trDate(t) !== date || t < now + 20 * 60_000) continue;
      if (after && new Date(t + 3 * 3600_000).toISOString().slice(11, 16) < after) continue;
      const af = afFor(m);
      const g = gapsFor(m, af);
      if (!g) continue;
      const league = (af && (op?.fx[String(af.id)] as { league?: string } | undefined)?.league) || m.match.league;
      if (lig && !league.toLocaleLowerCase("tr").includes(lig) && !m.match.league.toLocaleLowerCase("tr").includes(lig)) continue;
      for (const r of g.rows) {
        if (!MAIN.test(r.key) || (!r.direct && !r.key.startsWith("dc:"))) continue;
        const grp = groupOf(r.key);
        if (haric.has(grp) || (sadece.size && !sadece.has(grp))) continue;
        if (r.odd < 1.15 || r.odd > legOdd || r.pForeign < 0.35) continue;
        cands.push({ id: m.match.id, home: m.match.home.name, away: m.match.away.name, league, kickoff: m.match.kickoff, key: r.key, market: r.market, selection: r.selection, odd: r.odd, p: r.pForeign, book: r.book, adj: r.pForeign * (stats[grp]?.factor ?? 1) });
      }
    }
    // abone kuponu: o gün aldığı maçlar tekrar gelmesin
    const used = new Set<string>(Array.isArray(a._haricMac) ? (a._haricMac as string[]) : []);
    const out: AsistanKupon[] = [];
    for (let k = 0; k < adet; k++) {
      const legs = best(cands, n, min, max, used);
      if (!legs) break;
      legs.forEach((l) => used.add(l.id));
      const clean = legs.map(({ ...l }) => { delete (l as { adj?: number }).adj; return l as KuponLeg; }).sort((x, y) => x.kickoff.localeCompare(y.kickoff));
      out.push({ id: `${now}-${k}`, at: new Date(now).toISOString(), istek: istek.slice(0, 200), legs: clean, odd: Math.round(clean.reduce((s, l) => s * l.odd, 1) * 100) / 100 });
    }
    if (out.length && !a._nosave) await saveKupons(out);
    if (a._ham) return out;
    return out.length
      ? {
          kuponlar: out.map((k, i) => ({
            no: i + 1,
            toplam_oran: k.odd,
            birlikte_tutma_ihtimali_yurtdisi: `%${Math.round(k.legs.reduce((s, l) => s * l.p, 1) * 100)}`,
            maclar: k.legs.map((l) => ({ saat: tm(l.kickoff), mac: `${l.home} – ${l.away}`, lig: l.league, mac_id: l.id, tercih: `${l.market} · ${l.selection}`, iddaa_orani: l.odd, yurtdisi_ihtimal: `%${Math.round(l.p * 100)}` })),
          })),
          aday_sayisi: cands.length,
        }
      : { hata: `Şartlara uyan kupon bulunamadı (aday tercih: ${cands.length}). Oran aralığını genişletmeyi ya da maç sayısını değiştirmeyi öner.` };
  }
  if (name === "mac_ara") {
    const q = String(a.sorgu ?? "");
    const pre = searchMatches(await analyses(), q, now, 8).map((m) => ({ mac_id: m.match.id, mac: `${m.match.home.name} – ${m.match.away.name}`, lig: m.match.league, saat: tm(m.match.kickoff), canli: false }));
    const live = searchLive(await liveEvents().catch(() => []), q).slice(0, 5).map((e) => ({ mac_id: `live-${e.iddaaId}`, mac: `${e.home} – ${e.away}`, canli: true, dakika: e.min, skor: `${e.hg}-${e.ag}` }));
    return [...live, ...pre].length ? [...live, ...pre] : { hata: `'${q}' için maç bulunamadı` };
  }
  if (name === "secenekler") {
    const id = String(a.mac_id ?? "");
    if (id.startsWith("live-")) {
      const { liveOptions } = await import("../tgManual");
      const e = (await liveEvents()).find((x) => `live-${x.iddaaId}` === id);
      if (!e) return { hata: "Maç canlı bültende yok" };
      return (await liveOptions(e)).map((o) => ({ anahtar: o.key, tercih: `${o.market} · ${o.selection}`, oran: o.odd }));
    }
    const m = (await analyses()).find((x) => x.match.id === id);
    if (!m) return { hata: "Maç bulunamadı" };
    return (await pickOptions(m, now)).filter((o) => MAIN.test(o.key) || /^(ht1x2|htft|tg|res_ou|ou_btts):/.test(o.key)).slice(0, 80).map((o) => ({ anahtar: o.key, tercih: `${o.market} · ${o.selection}`, oran: o.odd, ...(o.fair ? { yurtdisi_adil: Number(o.fair.toFixed(2)) } : {}) }));
  }
  if (name === "kanalda_paylas") {
    const id = String(a.mac_id ?? ""),
      key = String(a.secenek ?? ""),
      not = typeof a.not === "string" ? a.not : undefined;
    const r = id.startsWith("live-") ? await shareLiveManual(Number(id.slice(5)), key, not) : await shareManual(await analyses(), id, key, not);
    return r.ok ? { tamam: "Kanalda paylaşıldı; maç bitince sonucu otomatik gidecek." } : { hata: r.error };
  }
  if (name === "skor_tahmini") {
    const m = (await analyses()).find((x) => x.match.id === String(a.mac_id ?? ""));
    if (!m) return { hata: "Maç bulunamadı (canlı maçlar için skor tahmini yok)" };
    const pct = (x: number) => `%${Math.round(x * 100)}`;
    return {
      mac: `${m.match.home} - ${m.match.away}`,
      saat: tm(m.match.kickoff),
      en_olasi_skorlar: m.summary.topScores.slice(0, 5).map((t) => `${t.score} (${pct(t.prob)})`),
      gol_beklentisi: `${m.lambda.home.toFixed(2)} - ${m.lambda.away.toFixed(2)}`,
      ms_1_x_2: m.model1x2.map(pct).join(" / "),
      ust_2_5: pct(m.summary.over25),
      karsilikli_gol: pct(m.summary.btts),
    };
  }
  if (name === "mac_sonucu") {
    const takim = String(a.takim ?? "").trim();
    const bugun = new Date().toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "long" });
    // önce internette (Google Arama) ara; olmazsa SportScore
    const w = await webAra(`Bugün ${bugun}. ${takim} futbol takımının oynadığı son biten maç(lar)ın skoru nedir? Tarih, turnuva, ev sahibi, skor, deplasman ve varsa gol atanlarla kısa yaz. Henüz bitmemiş/oynanmakta olan maç varsa onu ayrıca belirt.`);
    if ("cevap" in w) return { takim, internetten: w.cevap, kaynaklar: w.kaynaklar };
    const r = await teamRecent(takim).catch(() => null);
    return r ? { takim: r.team, son_maclar: r.matches.map((m) => ({ tarih: m.date, mac: `${m.home} ${m.score} ${m.away}`, turnuva: m.competition })), kaynak: "Powered by SportScore" } : { hata: `'${takim}' için sonuç bulunamadı (internet: ${w.hata})` };
  }
  if (name === "karne") {
    const list = await settleKupons(12_000);
    const dec = list.filter((k) => typeof k.won === "boolean");
    const won = dec.filter((k) => k.won).length;
    const profit = dec.reduce((s, k) => s + (k.won ? (k.odd - 1) * 100 : -100), 0);
    const st = learn(list);
    return {
      kupon: { toplam: list.length, sonuclanan: dec.length, tutan: won, kar_100tl: Math.round(profit) },
      ogrenme: Object.entries(st).map(([g, s]) => ({ tur: GROUP_LABEL[g] ?? g, mac: s.n, tutan: s.won, beklenen: Number(s.exp.toFixed(1)), katsayi: Number(s.factor.toFixed(2)) })),
      not: "Katsayı 1'in üstündeyse o tür yurt dışının beklediğinden sık tutmuş ve kuponlarda öne çıkarılıyor; altındaysa geri planda. Az sonuçla katsayı 1'e yakın kalır.",
    };
  }
  if (name === "oran_aciklari") {
    const afFor = await foreignOddsLookup(now);
    const g = scanGaps(await analyses(), 0, now, afFor).flatMap((x) => x.rows.map((r) => ({ x, r }))).sort((p, q) => q.r.gap - p.r.gap).slice(0, 8);
    return g.length ? g.map(({ x, r }) => ({ mac_id: x.a.match.id, mac: `${x.a.match.home.name} – ${x.a.match.away.name}`, saat: tm(x.a.match.kickoff), tercih: `${r.market} · ${r.selection}`, anahtar: r.key, iddaa: r.odd, yurtdisi_adil: Number(r.fairOdd.toFixed(2)), acik: `%${(r.gap * 100).toFixed(1)}` })) : { bilgi: "Şu an artı açık yok." };
  }
  if (name === "hafizaya_yaz") return { notlar: await addNote(String(a.not ?? "")) };
  if (name === "hafizadan_sil") return { notlar: await removeNote(Number(a.no ?? 0) - 1) };
  return { hata: `Bilinmeyen araç: ${name}` };
}

export async function notesText(): Promise<string> {
  const n = await loadNotes();
  return n.length ? n.map((x, i) => `${i + 1}. ${x}`).join("\n") : "(henüz not yok)";
}
export function resetCtx() {
  ctx = null;
}
