import { loadAnalyses } from "@/lib/data";
import { kickoffParts } from "@/lib/format";
import { loadManual, pickOptions, searchMatches } from "@/lib/tgManual";
import { shareManualNow } from "./actions";

/** Admin: lig / takım / karşılaşma arayıp tercihi seçerek kanalda görselli paylaşım */
export default async function ManualShare({ q, mac }: { q?: string; mac?: string }) {
  const { analyses } = await loadAnalyses();
  const now = Date.now();
  const found = q ? searchMatches(analyses, q, now) : [];
  const sel = mac ? analyses.find((a) => a.match.id === mac && Date.parse(a.match.kickoff) > now) : undefined;
  const opts = sel ? await pickOptions(sel, now) : [];
  const groups = new Map<string, typeof opts>();
  for (const o of opts) groups.set(o.market, [...(groups.get(o.market) ?? []), o]);
  const recent = (await loadManual()).slice(-8).reverse();
  const link = (id: string) => `/admin?${new URLSearchParams({ ...(q ? { q } : {}), mac: id })}#manuel`;

  return (
    <section className="card pad adm" id="manuel">
      <h2 className="card-title">✍️ Elle paylaşım</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Lig, takım ya da karşılaşma ara (ör. &quot;galatasaray&quot;, &quot;premier league&quot;, &quot;beşiktaş galatasaray&quot;), maçı ve tercihi seç;
        &quot;GÜNÜN TERCİHİ&quot; görseli ve metniyle kanala gider. Maç bitince sonucu otomatik paylaşılır.
      </p>
      <form method="get" action="/admin" className="mn-search">
        <input name="q" type="search" placeholder="Lig, takım ya da maç ara…" defaultValue={q ?? ""} autoComplete="off" />
        <button className="btn primary">Ara</button>
      </form>

      {q && !sel && (
        <div className="mn-list">
          {found.length === 0 && <p className="muted small">&quot;{q}&quot; için başlamamış maç bulunamadı.</p>}
          {found.map((a) => {
            const k = kickoffParts(a.match.kickoff);
            return (
              <a key={a.match.id} href={link(a.match.id)} className="mn-match">
                <span className="small muted">
                  {k.date} · {k.time} · {a.match.league}
                </span>
                <b>
                  {a.match.home.name} – {a.match.away.name}
                </b>
              </a>
            );
          })}
        </div>
      )}

      {sel && (
        <form action={shareManualNow} className="mn-pick">
          <input type="hidden" name="id" value={sel.match.id} />
          <input type="hidden" name="q" value={q ?? ""} />
          <div className="mn-sel">
            <span className="small muted">
              {kickoffParts(sel.match.kickoff).date} · {kickoffParts(sel.match.kickoff).time} · {sel.match.league}
            </span>
            <b>
              {sel.match.home.name} – {sel.match.away.name}
            </b>
            <a href={q ? `/admin?q=${encodeURIComponent(q)}#manuel` : "/admin#manuel"} className="small">
              ‹ başka maç seç
            </a>
          </div>
          {opts.length === 0 && <p className="muted small">Bu maçta iddaa oranı yok.</p>}
          {[...groups].map(([market, list]) => (
            <fieldset key={market} className="mn-grp">
              <legend>{market}</legend>
              {list.map((o) => (
                <label key={o.key} className="mn-opt">
                  <input type="radio" name="key" value={o.key} required />
                  <span>{o.selection}</span>
                  <b className="gold">{o.odd.toFixed(2)}</b>
                  {o.gap !== undefined && o.gap >= 0 && <span className="pos small">açık +%{(o.gap * 100).toFixed(1)}</span>}
                </label>
              ))}
            </fieldset>
          ))}
          {opts.length > 0 && (
            <>
              <label className="mn-note">
                <span className="small muted">Not (isteğe bağlı, görselde ve metinde çıkar)</span>
                <textarea name="note" rows={2} maxLength={220} placeholder="ör. Beşiktaş son 5 iç saha maçında hep gol attı." />
              </label>
              <button className="btn primary block">📤 Kanalda paylaş</button>
            </>
          )}
        </form>
      )}

      {recent.length > 0 && (
        <div className="adm-list" style={{ marginTop: 12 }}>
          <div className="small muted">Son elle paylaşımlar</div>
          {recent.map((p) => (
            <div key={p.id + p.key + p.at} className="learn-row">
              <b className={p.won === true ? "pos" : p.won === false ? "neg" : "muted"}>{p.won === true ? "✓" : p.won === false ? "✗" : "…"}</b>
              <span className="small">
                {p.home} – {p.away}
                {p.res ? ` · ${p.res.hg}-${p.res.ag}` : ""}
              </span>
              <span className="small">
                <b>{p.label}</b> @ {p.odd.toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
