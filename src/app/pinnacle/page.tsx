import Link from "next/link";
import { loadAnalyses } from "@/lib/data";
import { kickoffParts } from "@/lib/format";
import { foreignOddsLookup } from "@/lib/foreignOdds";
import { gapsFor } from "@/lib/oddsGap";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import type { AfOdds } from "@/lib/providers/apiFootball";
import { refreshPinnacle } from "./actions";

export const dynamic = "force-dynamic";

const norm = (s: string) =>
  s
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşü]/g, (c) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" })[c] ?? c)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ");
const f2 = (x: number) => x.toFixed(2);
const ln = (k: string) => k.replace(".", ",");
const fair2 = (a: number, b: number) => {
  const s = 1 / a + 1 / b;
  return [a * s, b * s];
};

type LineMk = "ou" | "ou1h" | "homeGoals" | "awayGoals" | "corners" | "homeCorners" | "awayCorners" | "cards";

function Pin({ af, home, away }: { af: AfOdds; home: string; away: string }) {
  const rows: { title: string; cells: { label: string; odd: number; fair: number }[] }[] = [];
  if (af.h2h) {
    const s = 1 / af.h2h[0] + 1 / af.h2h[1] + 1 / af.h2h[2];
    rows.push({ title: "Maç sonucu", cells: ["1", "X", "2"].map((l, i) => ({ label: l, odd: af.h2h![i], fair: af.h2h![i] * s })) });
  }
  if (af.btts) {
    const [y, n] = fair2(af.btts[0], af.btts[1]);
    rows.push({ title: "Karşılıklı gol", cells: [{ label: "Var", odd: af.btts[0], fair: y }, { label: "Yok", odd: af.btts[1], fair: n }] });
  }
  const fams: [LineMk, string][] = [
    ["ou", "Gol"],
    ["ou1h", "İlk yarı gol"],
    ["homeGoals", `${home} gol`],
    ["awayGoals", `${away} gol`],
    ["corners", "Korner"],
    ["homeCorners", `${home} korner`],
    ["awayCorners", `${away} korner`],
    ["cards", "Kart"],
  ];
  for (const [k, t] of fams) {
    const lines = af[k];
    if (!lines) continue;
    for (const [L, [o, u]] of Object.entries(lines).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const [fo, fu] = fair2(o, u);
      rows.push({ title: `${t} ${ln(L)}`, cells: [{ label: "Üst", odd: o, fair: fo }, { label: "Alt", odd: u, fair: fu }] });
    }
  }
  if (!rows.length) return <p className="muted small">Pinnacle bu maç için oran vermiyor.</p>;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {rows.map((r) => (
        <div key={r.title} style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) repeat(3, minmax(0,1fr))", gap: 6, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
          <span className="small" style={{ fontWeight: 700 }}>{r.title}</span>
          {r.cells.map((c) => (
            <div key={c.label} style={{ textAlign: "center" }}>
              <div className="muted small">{c.label}</div>
              <b style={{ fontSize: 17 }}>{f2(c.odd)}</b>
              <div className="muted" style={{ fontSize: 11 }}>adil {f2(c.fair)}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default async function PinnaclePage({ searchParams }: { searchParams: Promise<{ q?: string; id?: string; n?: string }> }) {
  const { q = "", id, n } = await searchParams;
  const admin = isAdmin(await currentUser());
  const now = Date.now();
  const { analyses } = await loadAnalyses();
  const live = analyses.filter((a) => Date.parse(a.match.kickoff) > now - 2.5 * 3600_000);
  const terms = norm(q).split(/\s+/).filter((x) => x.length >= 2);
  const hits = terms.length
    ? live
        .filter((a) => {
          const hay = norm(`${a.match.home.name} ${a.match.away.name} ${a.match.league}`);
          return terms.every((t) => hay.includes(t));
        })
        .sort((x, y) => x.match.kickoff.localeCompare(y.match.kickoff))
        .slice(0, 25)
    : [];
  const sel = id ? analyses.find((a) => a.match.id === id) : hits.length === 1 ? hits[0] : undefined;
  const afFor = sel ? await foreignOddsLookup(now) : null;
  const af = sel && afFor ? afFor(sel) : null;
  const g = sel && af ? gapsFor(sel, af) : null;
  const cmp = g ? [...g.rows].sort((x, y) => y.gap - x.gap).slice(0, 30) : [];

  return (
    <div className="page-narrow">
      <div className="page-head">
        <h1>Pinnacle oranı</h1>
        <span className="muted small">Maçı yaz, yurt dışı (Pinnacle) oranlarını gör</span>
      </div>

      <form className="card pad" action="/pinnacle" style={{ display: "flex", gap: 8 }}>
        <input
          name="q"
          defaultValue={q}
          placeholder="Takım ya da lig, ör. Karma"
          autoComplete="off"
          style={{ flex: 1, minWidth: 0, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--bg-2)", color: "var(--text)", fontSize: 16 }}
        />
        <button className="btn primary">Ara</button>
      </form>

      {n && <div className="notice subtle">{n}</div>}

      {terms.length > 0 && !hits.length && !sel && <div className="card pad muted">“{q}” için bugün ve sonraki günlerde maç bulunamadı.</div>}

      {hits.length > 1 && (
        <div className="card pad" style={{ display: "grid", gap: 4 }}>
          {hits.map((a) => {
            const k = kickoffParts(a.match.kickoff);
            const on = a.match.id === sel?.match.id;
            return (
              <Link key={a.match.id} href={`/pinnacle?q=${encodeURIComponent(q)}&id=${encodeURIComponent(a.match.id)}`} style={{ display: "flex", gap: 10, padding: "8px 6px", borderRadius: 10, background: on ? "var(--bg-2)" : undefined }}>
                <span className="muted small" style={{ width: 86, flexShrink: 0 }}>
                  {k.date.split(" ").slice(0, 2).join(" ")} {k.time}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{a.match.home.name} – {a.match.away.name}</b>
                  <span className="muted small"> · {a.match.league}</span>
                </span>
              </Link>
            );
          })}
        </div>
      )}

      {sel && (
        <section className="card pad">
          <div className="muted small">
            {kickoffParts(sel.match.kickoff).date} · {kickoffParts(sel.match.kickoff).time} · {sel.match.league}
          </div>
          <h2 className="card-title" style={{ marginTop: 4 }}>
            {sel.match.home.name} – {sel.match.away.name}
          </h2>
          {admin && (
            <form action={refreshPinnacle} style={{ marginTop: 8 }}>
              <input type="hidden" name="id" value={sel.match.id} />
              <input type="hidden" name="q" value={q} />
              <button className="btn block">🔄 Pinnacle&apos;dan şimdi güncelle</button>
            </form>
          )}

          <h3 style={{ marginTop: 16 }}>Pinnacle oranları</h3>
          {af ? <Pin af={af} home={sel.match.home.name} away={sel.match.away.name} /> : <p className="muted small">Bu maç için Pinnacle oranı yok ya da henüz eşleşmedi. “Şimdi güncelle” ile deneyebilirsin.</p>}

          {cmp.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>iddaa ile karşılaştırma</h3>
              <p className="muted small" style={{ marginTop: 0 }}>Açık: iddaa oranının Pinnacle adil oranına göre farkı (artı = iddaa daha yüksek veriyor).</p>
              <div style={{ display: "grid", gap: 0 }}>
                {cmp.map((r) => (
                  <div key={r.key} style={{ display: "grid", gridTemplateColumns: "minmax(0,1.6fr) repeat(3, minmax(0,1fr))", gap: 6, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                    <span className="small">
                      <span className="muted">{r.market}</span> · <b>{r.selection}</b>
                      {!r.direct && <span className="muted"> (türetilmiş)</span>}
                    </span>
                    <span style={{ textAlign: "center" }}>
                      <span className="muted" style={{ fontSize: 11, display: "block" }}>iddaa</span>
                      <b>{f2(r.odd)}</b>
                    </span>
                    <span style={{ textAlign: "center" }}>
                      <span className="muted" style={{ fontSize: 11, display: "block" }}>Pinnacle adil</span>
                      <b>{f2(r.fairOdd)}</b>
                    </span>
                    <b className={r.gap >= 0 ? "pos" : "neg"} style={{ textAlign: "center" }}>
                      {r.gap >= 0 ? "+" : "−"}%{Math.abs(r.gap * 100).toFixed(1)}
                    </b>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
