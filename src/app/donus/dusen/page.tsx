import Link from "next/link";
import AutoRefresh from "@/components/AutoRefresh";
import { loadAnalyses } from "@/lib/data";
import { kickoffParts } from "@/lib/format";
import { loadIddaaOpen } from "@/lib/openOdds";
import { trDate } from "@/lib/tracking";
import { loadDonusDay } from "@/lib/donus";
import { foreignOddsLookup } from "@/lib/foreignOdds";
import { derivedProb } from "@/lib/oddsGap";
import { openingOddsCached } from "@/lib/providers/oddsPapi";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { telegramConfig } from "@/lib/telegram";
import { loadManual } from "@/lib/tgManual";
import { shareDonusDropToChannel } from "@/app/dusen-oranlar/actions";

export const dynamic = "force-dynamic";

const OUTS = ["1/2", "2/1"] as const;
const pct = (x: number) => `%${(x * 100).toFixed(1).replace(".", ",")}`;
const FILTERS = [
  { id: "hepsi", label: "Hepsi" },
  { id: "5", label: "%5+" },
  { id: "10", label: "%10+" },
] as const;

type Row = {
  id: string; home: string; away: string; league: string; kickoff: string; outcome: string; open: number; now: number; drop: number; openAt: string; prob?: number; inDonus: boolean;
  /** Pinnacle'ın 1X2 + Alt/Üst oranlarından hesaplanan adil İY/MS oranı: açılış ve şimdi */
  fOpen?: number; fNow?: number;
};

export default async function DonusDropsPage({ searchParams }: { searchParams: Promise<{ f?: string; tg?: string }> }) {
  const q = await searchParams;
  const admin = isAdmin(await currentUser()) && !!telegramConfig();
  const sharedSet = admin ? new Set((await loadManual()).map((p) => `${p.id}|${p.key}`)) : new Set<string>();
  const f = FILTERS.some((x) => x.id === q.f) ? q.f! : "hepsi";
  const min = f === "hepsi" ? 0.0001 : Number(f) / 100;
  const { analyses, banner } = await loadAnalyses();
  const now = Date.now();
  const upcoming = analyses.filter((a) => {
    const t = Date.parse(a.match.kickoff);
    return t > now && t <= now + 72 * 3600_000;
  });
  const dates = [...new Set(upcoming.map((a) => trDate(Date.parse(a.match.kickoff))))];
  const [opens, picks] = await Promise.all([
    Promise.all(dates.map(async (d) => [d, await loadIddaaOpen(d)] as const)).then((x) => new Map(x)),
    Promise.all(dates.map((d) => loadDonusDay(d).catch(() => null))),
  ]);
  const donusSet = new Set(picks.flat().filter((p) => p !== null).map((p) => `${p!.id}|${p!.outcome}`));

  const rows: Row[] = [];
  for (const a of upcoming) {
    const io = opens.get(trDate(Date.parse(a.match.kickoff)))?.[a.match.id];
    if (!io) continue;
    for (const o of OUTS) {
      const key = `htft:${o}`;
      const open = io.l[key];
      const cur = a.match.iddaa.find((l) => l.key === key)?.odd;
      if (!open || !cur || cur >= open) continue;
      rows.push({
        id: a.match.id, home: a.match.home.name, away: a.match.away.name, league: a.match.league, kickoff: a.match.kickoff, outcome: o, open, now: cur,
        drop: 1 - cur / open, openAt: io.k?.[key] ?? io.at, prob: a.htft?.find((h) => h.outcome === o)?.prob, inDonus: donusSet.has(`${a.match.id}|${o}`),
      });
    }
  }
  rows.sort((x, y) => y.drop - x.drop);
  // yurt dışı (Pinnacle) İY/MS açmaz: 1X2 + 2.5 Alt/Üst oranlarından hesaplanan adil oran
  const afFor = await foreignOddsLookup(now).catch(() => null);
  const byId = new Map(upcoming.map((a) => [a.match.id, a]));
  const pinOpen = new Map<string, Awaited<ReturnType<typeof openingOddsCached>>>();
  for (const r of rows.slice(0, 80)) {
    const a = byId.get(r.id)!;
    const af = afFor?.(a);
    if (!af) continue;
    const key = `htft:${r.outcome}`;
    const pn = derivedProb(a, af, key);
    if (pn) r.fNow = 1 / pn;
    const fid = String(af.id);
    if (fid.startsWith("id")) {
      if (!pinOpen.has(fid)) pinOpen.set(fid, await openingOddsCached(fid).catch(() => undefined));
      const po = pinOpen.get(fid);
      const p0 = po ? derivedProb(a, po.odds, key) : null;
      if (p0) r.fOpen = 1 / p0;
    }
  }
  const shown = rows.filter((r) => r.drop >= min);
  const hm = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="page-narrow">
      {banner && <div className="notice">⚠ {banner}</div>}
      <AutoRefresh seconds={120} />
      <div className="seg oa-switch">
        <Link href="/donus">🔄 Dönüş seçimleri</Link>
        <Link href="/donus/dusen" className="on">
          📉 Oranı düşenler
        </Link>
      </div>
      {q.tg && <div className={`notice ${q.tg === "ok" ? "subtle" : ""}`}>{q.tg === "ok" ? "✓ Kanalda paylaşıldı. Maç bitince sonucu otomatik gönderilecek." : `⚠ ${q.tg}`}</div>}
      <div className="page-head">
        <h1>1/2 · 2/1 oranı düşenler</h1>
        <span className="muted small">{rows.length} tercih</span>
      </div>
      <p className="muted small rule-note">
        <b>Yurt dışı (hesap)</b>: Pinnacle ve diğer yurt dışı şirketler İY/MS pazarı açmaz; bu oran Pinnacle&apos;ın maç sonucu ve 2.5 Alt/Üst
        oranlarından (açılış ve şimdi) hesaplanan adil İY/MS oranıdır. iddaa&apos;da İY/MS <b>1/2</b> ve <b>2/1</b> oranı, maçın bültende ilk görüldüğü andan bu yana düşen maçlar. Dönüş oranının düşmesi, o maçta
        dönüş ihtimalinin arttığı yönünde para ya da bilgi geldiğini gösterebilir; kesin tutacağı anlamına gelmez. <b>🔄 Dönüş&apos;te</b> etiketi, maçın
        günün Dönüş seçimlerinde olduğunu gösterir.
      </p>
      <div className="daytabs gp-tabs" role="tablist">
        {FILTERS.map((x) => (
          <Link key={x.id} href={x.id === "hepsi" ? "/donus/dusen" : `/donus/dusen?f=${x.id}`} className={x.id === f ? "on" : ""} role="tab" aria-selected={x.id === f}>
            {x.label}
          </Link>
        ))}
      </div>
      <div className="oa-list">
        {shown.map((r) => {
          const k = kickoffParts(r.kickoff);
          return (
            <div key={`${r.id}|${r.outcome}`} id={`d-${r.id}`} className={`dr-card ${r.drop >= 0.1 ? "hi" : ""}`}>
              <div className="gp-ch">
                <span className="small muted">
                  {k.date} · {k.time} · {r.league}
                </span>
                <span className="dr-drop">↓ {pct(r.drop)}</span>
              </div>
              <Link href={`/mac/${r.id}`} className="gp-m">
                <b>{r.home}</b> – <b>{r.away}</b>
              </Link>
              <div className="gp-sel">
                İY/MS <b style={{ fontSize: 18 }}>{r.outcome}</b>
                {r.inDonus && <span className="gp-badge op">🔄 Dönüş&apos;te</span>}
              </div>
              <div className="dr-tbl">
                <span />
                <span className="h">Açılış</span>
                <span className="h">Şimdi</span>
                <span className="h">Değişim</span>
                <span className="l">iddaa</span>
                <span>{r.open.toFixed(2)}</span>
                <span className="gold">{r.now.toFixed(2)}</span>
                <span className="neg">↓ {pct(r.drop)}</span>
                <span className="l">Yurt dışı (hesap)</span>
                <span>{r.fOpen ? r.fOpen.toFixed(2) : "—"}</span>
                <span>{r.fNow ? r.fNow.toFixed(2) : "—"}</span>
                <span>
                  {r.fOpen && r.fNow
                    ? r.fNow < r.fOpen * 0.995
                      ? <span className="neg">↓ {pct(1 - r.fNow / r.fOpen)}</span>
                      : r.fNow > r.fOpen * 1.005
                        ? <span className="pos">↑ {pct(r.fNow / r.fOpen - 1)}</span>
                        : "aynı"
                    : "—"}
                </span>
              </div>
              <div className="small muted">
                Açılış {hm(r.openAt)}
                {r.prob !== undefined ? ` · Model olasılığı ${pct(r.prob)}` : ""}
                {r.fNow ? ` · iddaa yurt dışı hesabına göre ${r.now > r.fNow ? `+${pct(r.now / r.fNow - 1)} yüksek` : `${pct(1 - r.now / r.fNow)} düşük`}` : ""}
              </div>
              {admin &&
                (sharedSet.has(`${r.id}|htft:${r.outcome}`) ? (
                  <div className="gp-shared small">✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek</div>
                ) : (
                  <form action={shareDonusDropToChannel} className="gp-share">
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="key" value={`htft:${r.outcome}`} />
                    <button className="btn small-btn">📤 Kanalda paylaş</button>
                  </form>
                ))}
            </div>
          );
        })}
        {!shown.length && <div className="card pad empty">Şu an bu ölçütte oranı düşen 1/2 ya da 2/1 yok.</div>}
      </div>
      <p className="muted small" style={{ marginTop: 16 }}>
        iddaa açılış oranı: sistemin maçı bültende ilk gördüğü andaki oran (maçtan en çok 3 gün önce). Şimdi: son bülten (birkaç dakikada bir).
      </p>
    </div>
  );
}
