import { getJSON, getStore, setJSON } from "../auth/store";
import type { Kupon } from "../kupon";
import { settleLeg } from "../kupon";

/**
 * Kişisel asistanın hafızası (veritabanında; Vercel'de sunucu yok, her mesajda okunur):
 *  - bağlı Telegram sohbeti (yalnız admin), bağlama kodu
 *  - kalıcı notlar (kullanıcının tercihleri: "1.5 Alt koyma" gibi)
 *  - son konuşma geçmişi
 *  - asistanın yaptığı kuponlar ve sonuçları → tercih türüne göre öğrenme katsayıları
 */
const K = {
  chat: "asistan:chat",
  code: "asistan:code",
  secret: "asistan:secret",
  notes: "asistan:notlar",
  hist: (chat: string) => `asistan:gecmis:${chat}`,
  kupons: "asistan:kuponlar:v1",
  seen: (id: number) => `asistan:upd:${id}`,
};

export const linkedChat = () => getJSON<{ id: string; name?: string; at: string }>(K.chat).catch(() => null);
export const setLinkedChat = (id: string, name?: string) => setJSON(K.chat, { id, name, at: new Date().toISOString() });
export const unlinkChat = () => setJSON(K.chat, null);

export async function newLinkCode(): Promise<string> {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await setJSON(K.code, { code, exp: Date.now() + 15 * 60_000 });
  return code;
}
export async function useLinkCode(code: string): Promise<boolean> {
  const c = await getJSON<{ code: string; exp: number }>(K.code).catch(() => null);
  if (!c || c.code !== code.trim() || Date.now() > c.exp) return false;
  await setJSON(K.code, null);
  return true;
}

export async function webhookSecret(create = false): Promise<string | null> {
  const s = await getJSON<string>(K.secret).catch(() => null);
  if (s || !create) return s;
  const v = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  await setJSON(K.secret, v);
  return v;
}

/** Telegram aynı güncellemeyi tekrar gönderebilir: bir kez işlenir */
export async function firstSeen(updateId: number): Promise<boolean> {
  const store = getStore();
  if (!store) return true;
  return ((await store.incr(K.seen(updateId), 3600).catch(() => 1)) || 1) === 1;
}

/* ------------------------------------------------------------ notlar */
export const loadNotes = async () => (await getJSON<string[]>(K.notes).catch(() => null)) ?? [];
export async function addNote(n: string): Promise<string[]> {
  const list = (await loadNotes()).filter((x) => x !== n);
  list.push(n.slice(0, 300));
  await setJSON(K.notes, list.slice(-30));
  return list.slice(-30);
}
export async function removeNote(i: number): Promise<string[]> {
  const list = await loadNotes();
  if (i >= 0 && i < list.length) list.splice(i, 1);
  await setJSON(K.notes, list);
  return list;
}

/* ------------------------------------------------------------ konuşma geçmişi */
export type Turn = { role: "user" | "model"; text: string };
export const loadHistory = async (chat: string) => (await getJSON<Turn[]>(K.hist(chat)).catch(() => null)) ?? [];
export const saveHistory = (chat: string, h: Turn[]) => setJSON(K.hist(chat), h.slice(-14));

/* ------------------------------------------------------------ kuponlar ve öğrenme */
export interface AsistanKupon extends Kupon {
  id: string;
  at: string;
  istek: string;
}
export const loadKupons = async () => (await getJSON<AsistanKupon[]>(K.kupons).catch(() => null)) ?? [];
export async function saveKupons(add: AsistanKupon[]) {
  const list = await loadKupons();
  list.push(...add);
  await setJSON(K.kupons, list.slice(-300));
}

/** Biten maçları sonuçlandırır (sınırlı süre) */
export async function settleKupons(budgetMs = 15_000): Promise<AsistanKupon[]> {
  const list = await loadKupons();
  const end = Date.now() + budgetMs;
  let ch = false;
  for (const k of list) {
    if (typeof k.won === "boolean" || k.won === null) continue;
    for (const l of k.legs) {
      if (Date.now() > end) break;
      if (await settleLeg(l).catch(() => false)) ch = true;
    }
    if (k.legs.some((l) => l.won === false)) k.won = false;
    else if (k.legs.every((l) => l.won === true)) k.won = true;
    else if (k.legs.every((l) => typeof l.won === "boolean" || l.won === null) && k.legs.some((l) => l.won === null)) k.won = null;
  }
  if (ch) await setJSON(K.kupons, list);
  return list;
}

/** Tercih türü (öğrenme ve dışlama için) */
export function groupOf(key: string): string {
  if (/^1x2:/.test(key)) return "ms";
  if (/^dc:/.test(key)) return "cs";
  if (/^btts:/.test(key)) return "kg";
  if (/^ou:[\d.]+:o$/.test(key)) return "ust";
  if (/^ou:[\d.]+:u$/.test(key)) return "alt";
  if (/^(htou|ht1x2|htft)/.test(key)) return "iy";
  if (/^(hou|aou):/.test(key)) return "takim";
  if (/^(cor|hcor|acor):/.test(key)) return "korner";
  if (/^card:/.test(key)) return "kart";
  return "diger";
}
export const GROUP_LABEL: Record<string, string> = {
  ms: "Maç sonucu", cs: "Çifte şans", kg: "Karşılıklı gol", ust: "Gol üst", alt: "Gol alt", iy: "İlk yarı", takim: "Takım golleri", korner: "Korner", kart: "Kart", diger: "Diğer",
};

export interface GroupStat {
  n: number;
  won: number;
  /** yurt dışına göre beklenen tutan sayısı */
  exp: number;
  /** öğrenme katsayısı: (tutan + 10) / (beklenen + 10), 0,8–1,2 arası */
  factor: number;
}

/** Asistanın tüm sonuçlanmış kupon bacaklarından tercih türü başarısı */
export function learn(list: AsistanKupon[]): Record<string, GroupStat> {
  const out: Record<string, GroupStat> = {};
  for (const k of list)
    for (const l of k.legs) {
      if (typeof l.won !== "boolean") continue;
      const g = groupOf(l.key);
      const s = (out[g] ??= { n: 0, won: 0, exp: 0, factor: 1 });
      s.n++;
      s.won += l.won ? 1 : 0;
      s.exp += l.p;
    }
  for (const s of Object.values(out)) s.factor = Math.max(0.8, Math.min(1.2, (s.won + 10) / (s.exp + 10)));
  return out;
}
