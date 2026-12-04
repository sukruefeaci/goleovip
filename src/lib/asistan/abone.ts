import { getJSON, setJSON } from "../auth/store";
import { settleLeg, type Kupon } from "../kupon";
import { trDate } from "../tracking";
import { runTool } from "./tools";
import { loadOpenLineGaps } from "../openLineGap";

/**
 * Süreli bot aboneleri (kullanıcılar).
 *  - Admin süre seçip tek kullanımlık kod üretir; kullanıcı botta kodu yazınca süre o an başlar.
 *  - Kullanıcı yapay zekâ kullanmaz: butonlu menü (kupon al · açık oranlar · karnem).
 *  - Günde en çok 2 kupon; kuponlar maç bitince sonuçlanır ve kullanıcıya tuttu/yattı mesajı gider.
 */
export const GUNLUK_KUPON = 2;
const K = {
  codes: "abone:kodlar:v1",
  users: "abone:liste:v1",
  kupons: (chat: string) => `abone:kupon:${chat}`,
  duyurular: "abone:duyurular:v1",
};

export interface AboneKod {
  code: string;
  days: number;
  /** günlük kupon hakkı */
  limit?: number;
  at: string;
  note?: string;
  usedBy?: string;
  usedAt?: string;
}
export interface Abone {
  chat: string;
  name?: string;
  username?: string;
  code: string;
  start: string;
  end: string;
  /** günlük kupon hakkı (yoksa GUNLUK_KUPON) */
  limit?: number;
  /** gün → o gün aldığı kupon sayısı */
  daily?: { date: string; n: number };
  lastSeen?: string;
  /** admin iptal etti */
  cancelled?: boolean;
  /** süre bitti mesajı gönderildi mi */
  endedSent?: boolean;
}
export interface AboneKupon extends Kupon {
  id: string;
  at: string;
  resultSentAt?: string;
}

export const loadCodes = async () => (await getJSON<AboneKod[]>(K.codes).catch(() => null)) ?? [];
export const loadAbone = async () => (await getJSON<Record<string, Abone>>(K.users).catch(() => null)) ?? {};
const saveAbone = (m: Record<string, Abone>) => setJSON(K.users, m);
export const loadAboneKupons = async (chat: string) => (await getJSON<AboneKupon[]>(K.kupons(chat)).catch(() => null)) ?? [];
const saveAboneKupons = (chat: string, l: AboneKupon[]) => setJSON(K.kupons(chat), l.slice(-200));

export const limitOf = (u?: { limit?: number }) => u?.limit ?? GUNLUK_KUPON;
const clampLimit = (n: number) => Math.max(1, Math.min(100, Math.round(n || GUNLUK_KUPON)));

export const isActive = (a: Abone | undefined, now = Date.now()) => !!a && Date.parse(a.end) > now;

/** Admin: yeni kod (ör. GV-7K3QZP) */
export async function newAboneCode(days: number, note?: string, limit = GUNLUK_KUPON): Promise<AboneKod> {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => abc[b % abc.length]).join("");
  const k: AboneKod = { code: `GV-${rnd}`, days: Math.max(1, Math.min(365, Math.round(days))), limit: clampLimit(limit), at: new Date().toISOString(), ...(note ? { note: note.slice(0, 60) } : {}) };
  const list = await loadCodes();
  list.push(k);
  await setJSON(K.codes, list.slice(-300));
  return k;
}

/** Admin: kullanılmamış kodu sil */
export async function deleteAboneCode(code: string) {
  await setJSON(K.codes, (await loadCodes()).filter((c) => c.code !== code || c.usedBy));
}

/** Kullanıcı kodu yazdı: tek kullanımlık, süre şimdi başlar. Aktif aboneye yeni kod yazılırsa süre uzar. */
export async function redeem(raw: string, chat: string, name?: string, username?: string): Promise<{ ok: true; end: string } | { ok: false; error: string }> {
  const code = raw.trim().toUpperCase();
  const codes = await loadCodes();
  const c = codes.find((x) => x.code === code);
  if (!c) return { ok: false, error: "Kod geçersiz." };
  if (c.usedBy) return { ok: false, error: c.usedBy === chat ? "Bu kodu zaten kullandın." : "Bu kod daha önce kullanılmış." };
  const users = await loadAbone();
  const now = Date.now();
  const prev = users[chat];
  const from = isActive(prev, now) ? Date.parse(prev!.end) : now;
  const end = new Date(from + c.days * 86400_000).toISOString();
  users[chat] = { ...(prev ?? {}), chat, name, username, code, start: isActive(prev, now) ? prev!.start : new Date(now).toISOString(), end, limit: limitOf(c), endedSent: false, cancelled: false };
  c.usedBy = chat;
  c.usedAt = new Date(now).toISOString();
  await setJSON(K.codes, codes);
  await saveAbone(users);
  return { ok: true, end };
}

export const fmtDate = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const tm = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Admin: üyenin günlük kupon hakkını değiştir */
export async function setAboneLimit(chat: string, limit: number) {
  const users = await loadAbone();
  if (!users[chat]) return;
  users[chat].limit = clampLimit(limit);
  await saveAbone(users);
}

/** Kullanıcı: kupon al (günlük hak kadar) */
export async function aboneKupon(chat: string): Promise<string> {
  const users = await loadAbone();
  const u = users[chat];
  const today = trDate(Date.now());
  const n = u?.daily?.date === today ? u.daily.n : 0;
  const lim = limitOf(u);
  if (n >= lim) return `Bugünkü ${lim} kupon hakkını kullandın. Yarın yeni hakların açılır.`;
  const mine = await loadAboneKupons(chat);
  const usedToday = mine.filter((k) => trDate(Date.parse(k.at)) === today).flatMap((k) => k.legs.map((l) => l.id));
  const out = (await runTool("kupon_yap", { adet: 1, mac_sayisi: 2, _nosave: true, _ham: true, _haricMac: usedToday }, "abone")) as Kupon[] | { hata?: string };
  if (!Array.isArray(out) || !out.length) return "Şu an şartlara uyan kupon bulunamadı. Biraz sonra tekrar dene.";
  const k: AboneKupon = { ...out[0], id: `${Date.now()}`, at: new Date().toISOString() };
  mine.push(k);
  await saveAboneKupons(chat, mine);
  const fresh = await loadAbone();
  if (fresh[chat]) {
    fresh[chat].daily = { date: today, n: n + 1 };
    await saveAbone(fresh);
  }
  const lines = k.legs.map((l) => `⚽ ${tm(l.kickoff)} · ${l.home} – ${l.away}\n   ${l.market} · ${l.selection} @ ${l.odd.toFixed(2)}`);
  return `🎟 Kuponun (${n + 1}/${lim})\n\n${lines.join("\n\n")}\n\n💰 Toplam oran: ${k.odd.toFixed(2)}\n\nMaçlar bitince sonucu buraya gelecek.`;
}

/** Kullanıcı: açık oranlar */
export async function aboneAcik(): Promise<string> {
  const r = (await runTool("oran_aciklari", {}, "abone")) as { mac: string; saat: string; tercih: string; iddaa: number; yurtdisi_adil: number; acik: string }[] | { bilgi?: string };
  if (!Array.isArray(r) || !r.length) return "Şu an açık oran yok.";
  return `📊 Açık oranlar (iddaa, yurt dışından yüksek)\n\n${r.map((x) => `⚽ ${x.saat} · ${x.mac}\n   ${x.tercih}: iddaa ${x.iddaa.toFixed(2)} · yurt dışı ${x.yurtdisi_adil.toFixed(2)} · açık ${x.acik}`).join("\n\n")}`;
}

/** Kupon özeti (kullanıcının kendi karnesi ve admin paneli için) */
export function karneOf(list: AboneKupon[]) {
  const dec = list.filter((k) => typeof k.won === "boolean");
  const won = dec.filter((k) => k.won).length;
  const profit = dec.reduce((s, k) => s + (k.won ? (k.odd - 1) * 100 : -100), 0);
  return { toplam: list.length, sonuclanan: dec.length, tutan: won, yatan: dec.length - won, bekleyen: list.filter((k) => k.won === undefined).length, kar: Math.round(profit) };
}

/** Kullanıcı: karnem */
export async function aboneKarne(chat: string, u?: Abone): Promise<string> {
  const list = await loadAboneKupons(chat);
  const s = karneOf(list);
  const last = list
    .slice(-5)
    .reverse()
    .map((k) => `${k.won === true ? "✅" : k.won === false ? "❌" : k.won === null ? "➖" : "⏳"} ${tm(k.at)} · oran ${k.odd.toFixed(2)}`);
  return [
    "📈 Karnen",
    `Kupon: ${s.toplam} · Tutan: ${s.tutan} · Yatan: ${s.yatan} · Bekleyen: ${s.bekleyen}`,
    s.sonuclanan ? `Başarı: %${Math.round((s.tutan / s.sonuclanan) * 100)} · Her kupona 100 TL ile: ${s.kar >= 0 ? "+" : ""}${s.kar} TL` : "",
    last.length ? `\nSon kuponlar:\n${last.join("\n")}` : "",
    u ? `\n🎟 Günlük kupon hakkı: ${limitOf(u)}` : "",
    u ? `⏰ Üyelik bitişi: ${fmtDate(u.end)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Cron: abonelerin kuponlarını sonuçlandır, kullanıcıya tuttu/yattı gönder, süresi bitenlere haber ver */
export async function aboneTick(send: (chat: string, text: string) => Promise<void>, budgetMs = 20_000): Promise<{ sonuc: number; biten: number }> {
  const end = Date.now() + budgetMs;
  const users = await loadAbone();
  let sonuc = 0,
    biten = 0,
    uch = false;
  for (const u of Object.values(users)) {
    if (Date.now() > end) break;
    const list = await loadAboneKupons(u.chat);
    let ch = false;
    for (const k of list) {
      if (k.resultSentAt || Date.now() > end) continue;
      if (k.won === undefined) {
        for (const l of k.legs) if (await settleLeg(l).catch(() => false)) ch = true;
        if (k.legs.some((l) => l.won === false)) k.won = false;
        else if (k.legs.every((l) => l.won === true)) k.won = true;
        else if (k.legs.every((l) => l.won !== undefined)) k.won = null;
      }
      if (k.won === undefined) continue;
      const lines = k.legs.map((l) => `${l.won === true ? "✅" : l.won === false ? "❌" : "➖"} ${l.home} ${l.res ? `${l.res.hg}-${l.res.ag}` : ""} ${l.away} · ${l.selection}`);
      const head = k.won === true ? `✅ KUPONUN TUTTU! (oran ${k.odd.toFixed(2)})` : k.won === false ? `❌ Kuponun yattı (oran ${k.odd.toFixed(2)})` : "➖ Kupon sonuçlanamadı (maç verisi yok)";
      await send(u.chat, `${head}\n\n${lines.join("\n")}`);
      k.resultSentAt = new Date().toISOString();
      ch = true;
      sonuc++;
    }
    if (ch) await saveAboneKupons(u.chat, list);
    if (!isActive(u) && !u.endedSent) {
      await send(u.chat, "⏰ Üyelik süren doldu. Devam etmek için yöneticiden yeni kod al ve buraya yaz.");
      u.endedSent = true;
      uch = true;
      biten++;
    }
  }
  if (uch) await saveAbone(users);
  return { sonuc, biten };
}

/** Admin: tüm aktif abonelere duyuru */
export async function duyuruGonder(text: string, send: (chat: string, text: string) => Promise<void>): Promise<number> {
  const users = Object.values(await loadAbone()).filter((u) => isActive(u));
  for (const u of users) await send(u.chat, `📢 Duyuru\n\n${text}`);
  const list = (await getJSON<{ at: string; text: string; n: number }[]>(K.duyurular).catch(() => null)) ?? [];
  list.push({ at: new Date().toISOString(), text: text.slice(0, 1000), n: users.length });
  await setJSON(K.duyurular, list.slice(-30));
  return users.length;
}
export const loadDuyurular = async () => (await getJSON<{ at: string; text: string; n: number }[]>(K.duyurular).catch(() => null)) ?? [];

/** Kullanıcı son görülme (admin listesinde) */
export async function touch(chat: string, name?: string, username?: string) {
  const users = await loadAbone();
  if (!users[chat]) return;
  users[chat].lastSeen = new Date().toISOString();
  if (name) users[chat].name = name;
  if (username) users[chat].username = username;
  await saveAbone(users);
}

/** Kullanıcı: açılış çizgi açıkları (başlamamış maçlar) */
export async function aboneCizgi(): Promise<string> {
  const all = await loadOpenLineGaps();
  const now = Date.now();
  const fl = (x: number) => String(x).replace(".", ",");
  const up = all.filter((p) => Date.parse(p.kickoff) > now).sort((a, b) => a.kickoff.localeCompare(b.kickoff)).slice(0, 10);
  const dec = all.filter((p) => typeof p.won === "boolean");
  const won = dec.filter((p) => p.won).length;
  const head = `📏 Açılış çizgi açıkları\niddaa bir çizgiyi yurt dışından farklı açtığında yakalanır.${dec.length ? `\nŞimdiye kadar: ${won}/${dec.length} tuttu (%${Math.round((won / dec.length) * 100)})` : ""}`;
  if (!up.length) return `${head}\n\nŞu an başlamamış maçta açılış çizgi açığı yok.`;
  return `${head}\n\n${up
    .map((p) => `⚽ ${tm(p.kickoff)} · ${p.home} – ${p.away}\n   ${p.label} @ ${p.odd.toFixed(2)}\n   iddaa ${fl(p.iddaaOpen.line)}'ten açtı, ${p.book ?? "Pinnacle"} ${fl(p.foreignOpen.line)}'ten (${Math.abs(p.diff)} çizgi fark)`)
    .join("\n\n")}`;
}

/** Admin: üyeliği iptal et (hemen biter, kullanıcıya haber verilir) */
export async function cancelAbone(chat: string, send: (chat: string, text: string) => Promise<void>) {
  const users = await loadAbone();
  const u = users[chat];
  if (!u) return;
  u.end = new Date().toISOString();
  u.endedSent = true;
  u.cancelled = true;
  await saveAbone(users);
  await send(chat, "⛔ Üyeliğin yönetici tarafından iptal edildi.");
}
