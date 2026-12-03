import { getStore } from "../auth/store";
import { nameSimilarity } from "./teamNames";

/**
 * SportScore (sportscore.com/developers): ücretsiz, anahtarsız herkese açık futbol API'si.
 * Ücretsiz katman ~1000 istek / gün / IP; verinin gösterildiği yerde "Powered by SportScore" yazısı görünmelidir.
 * Kullanım: FotMob erişilemediğinde maç sonucu, ilk yarı skoru ve kart sayısı (korner istatistiği vermez).
 *   /api/widget/team/?sport=football&slug=<takım>  → takımın maçları (id, tarih, rakip, skor)
 *   /api/widget/match/?sport=football&id=<id>      → skor, ilk yarı skoru, olaylar (gol, kart)
 */
const BASE = "https://sportscore.com/api/widget";
const HEADERS = { "User-Agent": "goleovip/1.0 (+https://goleovip.vercel.app)", Accept: "application/json" };
/** günlük üst sınır (ücretsiz katman ~1000; pay bırakılır) */
const DAY_LIMIT = 800;
export const SPORTSCORE_CREDIT = "Powered by SportScore";

type SsMatch = { id?: string; url?: string; home?: string; away?: string; home_score?: string | null; away_score?: string | null; status?: string; time?: string };
type SsIncident = { type?: string; is_card?: boolean; side?: string; time?: number };
type SsDetail = { match?: SsMatch & { home_ht_score?: number | null; away_ht_score?: number | null; incidents?: SsIncident[] } };

export interface SsResult {
  ssId: string;
  finished: boolean;
  hg: number;
  ag: number;
  hht?: number;
  aht?: number;
  cards?: number;
}

const mem = new Map<string, { at: number; v: unknown }>();

async function budgetOk(): Promise<boolean> {
  const store = getStore();
  if (!store) return true;
  const k = `ss:day:${new Date().toISOString().slice(0, 10)}`;
  return ((await store.incr(k, 2 * 86400).catch(() => 0)) || 0) <= DAY_LIMIT;
}

async function get<T>(path: string, ttlMs: number): Promise<T | null> {
  const hit = mem.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  if (!(await budgetOk())) return null;
  try {
    const res = await fetch(`${BASE}${path}`, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const v = res.ok ? ((await res.json()) as T) : null;
    mem.set(path, { at: Date.now(), v }); // olmayan takım da önbelleğe alınır (tekrar sorulmasın)
    return v;
  } catch {
    return null;
  }
}

/** Takım adından SportScore sayfa adı adayları (ör. "Erzurumspor FK" → erzurumspor-fk, erzurumspor) */
export function slugCandidates(name: string): string[] {
  const tr: Record<string, string> = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u" };
  const base = name
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => tr[c] ?? c)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const strip = base.replace(/(^|-)(fk|fc|sc|sk|cf|ac|as|afc|cd|ud|sd|rc|bk|if|jk|spor-kulubu|kulubu)(?=-|$)/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  // sitede kulüp ön/son ekleri çoğu zaman yazılmaz (Hoffenheim → tsg-hoffenheim, Augsburg → fc-augsburg)
  const core = strip || base;
  const extra = ["fc", "sc", "sv", "tsg", "vfl", "vfb", "ac", "as", "cd", "ud", "sd", "rc", "us", "ss"].map((x) => `${x}-${core}`);
  return [...new Set([base, strip, `${core}-fc`, ...extra].filter(Boolean))].slice(0, 9);
}

/** Alt yaş / kadın / B takımı (bizim maç adında yoksa) */
const youth = (team: string, ours: string) => /\b(u1\d|u2\d|ii|b|women|w|reserves?)\b/i.test(team) && !/\b(u1\d|u2\d|ii|b|women|w|reserves?)\b/i.test(ours);

/** Maçı bul: ev sahibinin (olmazsa deplasmanın) maç listesinde başlama saati ±3 sa ve rakip adı benzer */
export async function findSsMatch(e: { home: string; away: string; kickoff: string }): Promise<string | null> {
  const ko = Date.parse(e.kickoff);
  for (const [team, other, side] of [
    [e.home, e.away, "home"],
    [e.away, e.home, "away"],
  ] as const) {
    for (const slug of slugCandidates(team)) {
      const d = await get<{ team?: { name?: string }; matches?: SsMatch[] }>(`/team/?sport=football&slug=${encodeURIComponent(slug)}&limit=30`, 30 * 60_000);
      const list = d?.matches ?? [];
      if (!list.length || youth(d?.team?.name ?? "", team)) continue;
      let best: { id: string; s: number } | null = null;
      for (const m of list) {
        if (!m.time || Math.abs(Date.parse(m.time) - ko) > 3 * 3600_000) continue;
        const opp = side === "home" ? m.away : m.home;
        const s = nameSimilarity(opp ?? "", other);
        const id = m.id ?? m.url?.replace(/\/$/, "").split("/").pop();
        if (id && s >= 0.5 && (!best || s > best.s)) best = { id, s };
      }
      if (best) return best.id;
    }
  }
  return null;
}

/** Maç sonucu, ilk yarı skoru ve kart sayısı */
export async function ssResult(e: { home: string; away: string; kickoff: string }): Promise<SsResult | null> {
  const id = await findSsMatch(e);
  if (!id) return null;
  const d = await get<SsDetail>(`/match/?sport=football&id=${encodeURIComponent(id)}`, 10 * 60_000);
  const m = d?.match;
  if (!m || m.home_score == null || m.away_score == null) return null;
  const finished = m.status === "finished";
  const inc = m.incidents ?? [];
  return {
    ssId: id,
    finished,
    hg: Number(m.home_score),
    ag: Number(m.away_score),
    hht: typeof m.home_ht_score === "number" ? m.home_ht_score : undefined,
    aht: typeof m.away_ht_score === "number" ? m.away_ht_score : undefined,
    // kart: sarı ve kırmızı kart olayları (ikinci sarıdan kırmızı da bir olay)
    cards: finished ? inc.filter((x) => x.is_card).length : undefined,
  };
}

/** Takımın son biten maçları (en yeni önce): bot ve asistan için */
export async function teamRecent(name: string, limit = 5): Promise<{ team: string; matches: { date: string; home: string; away: string; score: string; competition?: string }[] } | null> {
  for (const slug of slugCandidates(name)) {
    const d = await get<{ team?: { name?: string }; matches?: (SsMatch & { competition?: string })[] }>(`/team/?sport=football&slug=${encodeURIComponent(slug)}&limit=30`, 15 * 60_000);
    const list = (d?.matches ?? []).filter((m) => m.status === "finished" && m.home_score != null && m.time);
    if (!list.length || youth(d?.team?.name ?? "", name)) continue;
    list.sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""));
    return {
      team: d?.team?.name ?? name,
      matches: list.slice(0, limit).map((m) => ({ date: m.time!.slice(0, 10), home: m.home ?? "", away: m.away ?? "", score: `${m.home_score}-${m.away_score}`, competition: m.competition })),
    };
  }
  return null;
}
