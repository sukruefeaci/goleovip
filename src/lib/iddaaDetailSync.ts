import { getStore } from "./auth/store";
import { foreignOddsLookup } from "./foreignOdds";
import { IDDAA_EVENT_URL, loadIddaaDetails, parseIddaaDetail, saveIddaaDetails } from "./providers/iddaaDetail";
import type { Analysis } from "./types";

/**
 * Yurt dışı (Pinnacle) oranı olan yaklaşan maçların iddaa detayını çeker: kart ve takım korneri çizgileri.
 * Yenileme: maça 4 saatten az kaldıysa 40 dk, yoksa 3 saatte bir. Çalışma başına en çok max maç.
 */
export async function syncIddaaDetails(analyses: Analysis[], now = Date.now(), max = 40): Promise<{ cekilen: number; hata: number; toplam: number }> {
  if (!getStore()) return { cekilen: 0, hata: 0, toplam: 0 };
  const afFor = await foreignOddsLookup(now);
  const det = await loadIddaaDetails();
  for (const [k, v] of Object.entries(det)) if (now - Date.parse(v.at) > 2 * 86400_000) delete det[k];
  const due = analyses
    .filter((a) => {
      const t = Date.parse(a.match.kickoff);
      if (!a.match.iddaaId || t <= now || t > now + 48 * 3600_000) return false;
      const af = afFor(a);
      if (!af || !(af.cards || af.corners || af.homeCorners || af.awayCorners)) return false;
      const d = det[a.match.iddaaId];
      const lim = t - now < 4 * 3600_000 ? 40 * 60_000 : 3 * 3600_000;
      return !d || now - Date.parse(d.at) > lim;
    })
    .sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff))
    .slice(0, max);
  let ok = 0,
    bad = 0;
  for (let i = 0; i < due.length; i += 4) {
    await Promise.all(
      due.slice(i, i + 4).map(async (a) => {
        try {
          const res = await fetch(IDDAA_EVENT_URL(a.match.iddaaId!), { cache: "no-store", signal: AbortSignal.timeout(15000), headers: { accept: "application/json" } });
          if (!res.ok) throw new Error(String(res.status));
          det[a.match.iddaaId!] = { at: new Date(now).toISOString(), lines: parseIddaaDetail(await res.json()) };
          ok++;
        } catch {
          bad++;
        }
      }),
    );
  }
  if (ok) await saveIddaaDetails(det);
  return { cekilen: ok, hata: bad, toplam: due.length };
}
