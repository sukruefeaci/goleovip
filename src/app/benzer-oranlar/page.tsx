import Link from "next/link";
import { loadAnalyses } from "@/lib/data";
import { kickoffParts } from "@/lib/format";
import { historyIfReady } from "@/lib/history";
import { trDate } from "@/lib/tracking";
import { benzerOf, rowOf, type Benzer } from "@/lib/benzer";
import AutoRefresh from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

const norm = (s: string) =>
  s
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşü]/g, (c) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" })[c] ?? c)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ");
const pct = (x: number) => `%${Math.round(x * 100)}`;
const th: React.CSSProperties = { padding: "6px 3px", fontSize: 11, color: "var(--muted)", fontWeight: 700, textAlign: "center", whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "6px 3px", textAlign: "center", whiteSpace: "nowrap", fontWeight: 700, fontSize: 13 };

function Card({ b, rank, q }: { b: Benzer; rank?: number; q: string }) {
  const a = b.oa.analysis;
  const k = kickoffParts(a.match.kickoff);
  const rows = b.oa.similar.slice(0, 10);
  const o = a.iddaaOdds;
  return (
    <section className="card pad">
      <div className="muted small">
        {rank ? <b style={{ color: "var(--brand)" }}>#{rank} · </b> : null}
        {k.date} · {k.time} · {a.match.league}
      </div>
      <h2 className="card-title" style={{ marginTop: 4 }}>
        {a.match.home.name} – {a.match.away.name}
      </h2>
      {o && (
        <div className="small" style={{ marginTop: 2 }}>
          iddaa MS: <b>{o[0].toFixed(2)}</b> · <b>{o[1].toFixed(2)}</b> · <b>{o[2].toFixed(2)}</b>
        </div>
      )}
      {b.best ? (
        <div style={{ marginTop: 10, padding: "10px 12px", borderRadius: 12, background: "var(--bg-2)", border: "1px solid var(--line)", fontSize: 14, lineHeight: 1.45 }}>
          Benzer oranlı <b>{b.best.n}</b> maçın <b className="pos">{pct(b.best.rate)}</b>&apos;i <b>{b.best.label}</b> bitti
          {b.best.odd ? (
            <>
              {" "}
              · iddaa oranı <b>{b.best.odd.toFixed(2)}</b>
            </>
          ) : null}
        </div>
      ) : (
        <div className="muted small" style={{ marginTop: 10 }}>
          Yeterli benzer maç yok ({b.oa.similar.length} maç; en az 20 gerekir).
        </div>
      )}
      {rows.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, tableLayout: "auto" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--line)" }}>
                <th style={{ ...th, textAlign: "left" }}>Benzer maç</th>
                <th style={th}>İY</th>
                <th style={th}>MS</th>
                <th style={th}>1X2</th>
                <th style={th}>Gol</th>
                <th style={th}>İY/MS</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => {
                const r = rowOf(m);
                return (
                  <tr key={i} style={{ borderBottom: "1px solid var(--line)" }}>
                    <td style={{ padding: "6px 3px 6px 0" }}>
                      <div style={{ fontWeight: 700, fontSize: 12.5, lineHeight: 1.25 }}>
                        {m.home} – {m.away}
                      </div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {m.league} · {m.date.slice(0, 4)}
                        <br />
                        {m.odds.map((x) => x.toFixed(2)).join(" · ")}
                      </div>
                    </td>
                    <td style={td}>{r.ht}</td>
                    <td style={td}>{r.ft}</td>
                    <td style={td}>{r.win}</td>
                    <td style={td}>
                      {r.goals}
                      {r.goals >= 4 ? "⚽" : ""}
                    </td>
                    <td style={td}>
                      {r.htft}
                      {r.turn ? "🔥" : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Link href={`/oran-analizi/${encodeURIComponent(a.match.id)}`} className="small" style={{ display: "inline-block", marginTop: 10 }}>
        Tüm benzer maçlar ve istatistikler ›
      </Link>
      {q && <span className="muted small"> </span>}
    </section>
  );
}

export default async function BenzerOranlar({ searchParams }: { searchParams: Promise<{ q?: string; id?: string }> }) {
  const { q = "", id } = await searchParams;
  const now = Date.now();
  const [{ analyses }, hist] = await Promise.all([loadAnalyses(), historyIfReady(4000)]);
  const upcoming = analyses.filter((a) => Date.parse(a.match.kickoff) > now && a.iddaaOdds);

  const terms = norm(q).split(/\s+/).filter((x) => x.length >= 2);
  const hits = terms.length
    ? upcoming
        .filter((a) => terms.every((t) => norm(`${a.match.home.name} ${a.match.away.name} ${a.match.league}`).includes(t)))
        .sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff))
        .slice(0, 25)
    : [];
  const sel = id ? analyses.find((a) => a.match.id === id) : hits.length === 1 ? hits[0] : undefined;

  let top: Benzer[] = [];
  if (hist && !terms.length && !sel) {
    const today = trDate(now);
    top = upcoming
      .filter((a) => trDate(Date.parse(a.match.kickoff)) === today)
      .map((a) => benzerOf(a, hist.matches))
      .filter((b) => b.best)
      .sort((x, y) => y.best!.rate - x.best!.rate)
      .slice(0, 5);
  }

  return (
    <div className="page-narrow">
      <Link href="/oran-analizi" className="back">
        ‹ Oran analizi
      </Link>
      <div className="page-head">
        <h1>Benzer oranlı maçlar</h1>
        <span className="muted small">Aynı oranlarla oynanmış geçmiş maçlar nasıl bitti?</span>
      </div>

      <form className="card pad" action="/benzer-oranlar" style={{ display: "flex", gap: 8 }}>
        <input
          name="q"
          defaultValue={q}
          placeholder="Takım ya da lig ara"
          autoComplete="off"
          style={{ flex: 1, minWidth: 0, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--bg-2)", color: "var(--text)", fontSize: 16 }}
        />
        <button className="btn primary">Ara</button>
      </form>

      {!hist && (
        <div className="notice subtle">
          Geçmiş maç arşivi yükleniyor, birkaç saniye içinde sayfa yenilenecek.
          <AutoRefresh seconds={6} />
        </div>
      )}

      {terms.length > 0 && !hits.length && !sel && <div className="card pad muted">“{q}” için başlamamış maç bulunamadı.</div>}

      {hits.length > 1 && !sel && (
        <div className="card pad" style={{ display: "grid", gap: 4 }}>
          {hits.map((a) => {
            const k = kickoffParts(a.match.kickoff);
            return (
              <Link key={a.match.id} href={`/benzer-oranlar?q=${encodeURIComponent(q)}&id=${encodeURIComponent(a.match.id)}`} style={{ display: "flex", gap: 10, padding: "8px 6px", borderRadius: 10 }}>
                <span className="muted small" style={{ width: 86, flexShrink: 0 }}>
                  {k.date.split(" ").slice(0, 2).join(" ")} {k.time}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>
                    {a.match.home.name} – {a.match.away.name}
                  </b>
                  <span className="muted small"> · {a.match.league}</span>
                </span>
              </Link>
            );
          })}
        </div>
      )}

      {sel && hist && (
        <>
          {hits.length > 1 && (
            <Link href={`/benzer-oranlar?q=${encodeURIComponent(q)}`} className="back">
              ‹ Arama sonuçları
            </Link>
          )}
          <Card b={benzerOf(sel, hist.matches)} q={q} />
        </>
      )}

      {!terms.length && !sel && hist && (
        <>
          <h2 style={{ margin: "6px 4px 0" }}>Günün en uyumlu 5 maçı</h2>
          <p className="muted small" style={{ margin: "0 4px" }}>
            Benzer oranlı geçmiş maçların en çok aynı sonuçla bittiği bugünkü maçlar (en az 20 örnek). 🔥 ilk yarı ile maç sonu kazananı farklı · ⚽ 4+ gol
          </p>
          {top.length ? top.map((b, i) => <Card key={b.oa.analysis.match.id} b={b} rank={i + 1} q="" />) : <div className="card pad muted">Bugün için uygun maç bulunamadı.</div>}
        </>
      )}
    </div>
  );
}
