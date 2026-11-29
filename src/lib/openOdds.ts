import { getJSON, getStore, setJSON } from "./auth/store";
import { trDate } from "./tracking";
import type { Analysis } from "./types";

/**
 * iddaa açılış oranları: sistem bir maçı bültende ilk gördüğü andaki oranlar (iddaa geçmiş oran vermez).
 * Gün başına tek kayıt: iddaa:open:<gün> → maç → { at, l: seçenek → oran }
 */
export interface IddaaOpen {
  at: string;
  l: Record<string, number>;
  /** Maç ilk kaydedildikten sonra eklenen seçeneklerin ilk görüldüğü an */
  k?: Record<string, string>;
}
const key = (d: string) => `iddaa:open:${d}`;

export async function recordIddaaOpen(analyses: Analysis[], now = Date.now()): Promise<number> {
  if (!getStore()) return 0;
  const byDate = new Map<string, Analysis[]>();
  for (const a of analyses) {
    const t = Date.parse(a.match.kickoff);
    if (t <= now || t > now + 72 * 3600_000) continue;
    const d = trDate(t);
    byDate.set(d, [...(byDate.get(d) ?? []), a]);
  }
  let added = 0;
  for (const [d, list] of byDate) {
    const cur = (await getJSON<Record<string, IddaaOpen>>(key(d)).catch(() => null)) ?? {};
    let ch = 0;
    for (const a of list) {
      const all = [...a.match.iddaa, ...(a.match.iddaaStat ?? [])];
      const ex = cur[a.match.id];
      if (ex) {
        // sonradan gelen pazarlar (ör. maç detayından kart çizgileri): ilk görüldükleri oranla eklenir
        let add = false;
        for (const x of all)
          if (ex.l[x.key] === undefined) {
            ex.l[x.key] = x.odd;
            (ex.k ??= {})[x.key] = new Date(now).toISOString();
            add = true;
          }
        if (add) ch++;
        continue;
      }
      const l: Record<string, number> = {};
      for (const x of all) l[x.key] = x.odd;
      cur[a.match.id] = { at: new Date(now).toISOString(), l };
      ch++;
    }
    if (ch) {
      await setJSON(key(d), cur).catch(() => {});
      added += ch;
    }
  }
  return added;
}

export async function loadIddaaOpen(date: string): Promise<Record<string, IddaaOpen>> {
  return (await getJSON<Record<string, IddaaOpen>>(key(date)).catch(() => null)) ?? {};
}
