import { getJSON, getStore, setJSON } from "../auth/store";
import type { MatchInput, OddsLine } from "../types";

/**
 * iddaa maç detayı (sportsbookv2.iddaa.com/sportsbook/event/<id>): toplu bültende olmayan pazarlar.
 * Tipler 29.11.2026'da Pinnacle oranlarıyla karşılaştırılarak çıkarıldı:
 *   48 Toplam korner A/Ü (bültende tek çizgi, detayda 5–6 çizgi) · 658 Toplam kart A/Ü
 *   822 Ev sahibi korner A/Ü · 823 Deplasman korner A/Ü
 * Resmi, belgelenmiş bir API değildir; kodlar habersiz değişebilir.
 */
export const IDDAA_EVENT_URL = (id: number) => `https://sportsbookv2.iddaa.com/sportsbook/event/${id}`;
const DETAIL_ST: Record<number, string> = { 48: "cor", 658: "card", 822: "hcor", 823: "acor" };
export const DETAIL_KEY = "iddaa:det:v1";

export interface IddaaDetail {
  at: string;
  lines: OddsLine[];
}
type RawMarket = { st?: number; sov?: string | number | null; mbc?: number; o?: { n?: string; odd?: number }[] };

/** Detay yanıtından korner / kart çizgileri */
export function parseIddaaDetail(raw: { data?: { m?: RawMarket[] } }): OddsLine[] {
  const out: OddsLine[] = [];
  const seen = new Set<string>();
  for (const m of raw.data?.m ?? []) {
    const prefix = DETAIL_ST[m.st ?? -1];
    const L = m.sov != null && m.sov !== "" ? Number(m.sov) : NaN;
    if (!prefix || !Number.isFinite(L) || L % 1 !== 0.5) continue;
    for (const o of m.o ?? []) {
      const side = o.n?.startsWith("Alt") ? "u" : o.n?.startsWith("Üst") ? "o" : null;
      if (!side || !o.odd || o.odd <= 1.01) continue; // 1.00 = kapalı
      const key = `${prefix}:${L}:${side}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, odd: o.odd, mbc: m.mbc ?? 1 } as OddsLine);
    }
  }
  return out;
}

export const loadIddaaDetails = async () => (await getJSON<Record<string, IddaaDetail>>(DETAIL_KEY).catch(() => null)) ?? {};
export const saveIddaaDetails = (d: Record<string, IddaaDetail>) => setJSON(DETAIL_KEY, d);

/** Analiz kurulurken: detaydan gelen, bültende olmayan korner/kart çizgilerini iddaaStat'a ekler (yalnız Oran açığı kullanır) */
export async function mergeIddaaDetail(all: MatchInput[], now = Date.now()): Promise<void> {
  if (!getStore()) return;
  const det = await loadIddaaDetails();
  for (const m of all) {
    const d = m.iddaaId ? det[m.iddaaId] : undefined;
    if (!d || now - Date.parse(d.at) > 6 * 3600_000) continue;
    const have = new Set([...m.iddaa, ...(m.iddaaStat ?? [])].map((l) => l.key));
    const extra = d.lines.filter((l) => !have.has(l.key));
    if (extra.length) m.iddaaStat = [...(m.iddaaStat ?? []), ...extra];
  }
}
