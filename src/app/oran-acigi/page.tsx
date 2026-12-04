import Link from "next/link";
import { loadAnalyses } from "@/lib/data";
import { kickoffParts } from "@/lib/format";
import { isLineGap, isSuspectGap, lineGapSize, scanGaps, type GapRow } from "@/lib/oddsGap";
import { afKey, findAfOdds, loadAfDay } from "@/lib/providers/apiFootball";
import { loadOpDay, needsOpSync, opKey, syncOddsPapi } from "@/lib/providers/oddsPapi";
import { inBackground } from "@/lib/background";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { telegramConfig } from "@/lib/telegram";
import { shareGapToChannel, shareOpenLineToChannel } from "./actions";
import { loadOpenLineGaps } from "@/lib/openLineGap";
import { gapDaySummary, loadAllGaps, oppositeKey, recordAllGaps, sharedGapKeys, shareOddsGaps } from "@/lib/tgGap";
import { trDate } from "@/lib/tracking";
import { loadIddaaOpen } from "@/lib/openOdds";
import { describe } from "@/lib/markets";

export const dynamic = "force-dynamic";

const MINS = [0, 3, 5, 10] as const;
const pc = (x: number) => `%${Math.round(x * 100)}`;
const fmtLine = (x: number) => x.toFixed(1).replace(".", ",");

type ShareCtx = { admin: boolean; matchId: string; shared: boolean; back: string; started: boolean };

function GapLine({ r, sh }: { r: GapRow; sh?: ShareCtx }) {
  const lg = isLineGap(r);
  return (
    <div className={`gp-row ${lg ? "gp-line" : ""}`}>
      <div className="gp-main">
        <span className="muted small">
          {r.market} {r.direct ? <span className="gp-tag">doğrudan</span> : <span className="gp-tag t">türetilmiş</span>}
        </span>
        <b>{r.selection}</b>
        {lg && r.line && (
          <span className="small gp-why">
            📏 Çizgi açığı: iddaa <b>{fmtLine(r.line.line)}</b> {r.line.side}&apos;e {r.odd.toFixed(2)} veriyor; yurt dışı bu oranı{" "}
            <b>{fmtLine(r.line.equivLine!)}</b> {r.line.side}&apos;te verirdi ({lineGapSize(r)} çizgi fark · beklenen {r.line.what}{" "}
            {r.line.expected.toFixed(2).replace(".", ",")})
          </span>
        )}
      </div>
      <div className="gp-odds">
        <div>
          <small>iddaa (tüm siteler)</small>
          <b className="gold">{r.odd.toFixed(2)}</b>
        </div>
        <div>
          <small>{r.book ?? "Yurt dışı"} adil</small>
          <b>{r.fairOdd.toFixed(2)}</b>
        </div>
        <div>
          <small>Açık</small>
          <b className={r.gap >= 0 ? "pos" : "neg"}>
            {r.gap >= 0 ? "+" : "−"}%{Math.abs(r.gap * 100).toFixed(1)}
          </b>
        </div>
      </div>
      <div className="muted small">Yurt dışına göre tutma ihtimali {pc(r.pForeign)}</div>
      {isSuspectGap(r) && (
        <div className="small gp-warn">⚠ Çok büyük açık: son dakika kadro / saha haberi ya da oran hatası olabilir. Oynamadan önce kontrol et.</div>
      )}
      {sh?.admin && !sh.started && (
        sh.shared ? (
          <div className="gp-shared small">✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek</div>
        ) : (
          <form action={shareGapToChannel} className="gp-share">
            <input type="hidden" name="id" value={sh.matchId} />
            <input type="hidden" name="key" value={r.key} />
            <input type="hidden" name="back" value={sh.back} />
            <button className="btn small-btn">📤 Kanalda paylaş</button>
          </form>
        )
      )}
    </div>
  );
}

export default async function OddsGapPage({ searchParams }: { searchParams: Promise<{ min?: string; cizgi?: string; tg?: string }> }) {
  const q = await searchParams;
  const admin = isAdmin(await currentUser()) && !!telegramConfig();
  const sharedSet = admin ? await sharedGapKeys().catch(() => new Set<string>()) : new Set<string>();
  const back = `/oran-acigi${q.min || q.cizgi ? `?${new URLSearchParams(Object.fromEntries(Object.entries({ min: q.min, cizgi: q.cizgi }).filter(([, v]) => v)) as Record<string, string>)}` : ""}`;
  const nowMs = Date.now();
  const min = MINS.includes(Number(q.min) as (typeof MINS)[number]) ? Number(q.min) : 0;
  const onlyLine = q.cizgi === "1";
  const { analyses, banner } = await loadAnalyses();
  // Yurt dışı oranlar: API-Football (bugün, yarın, öbür gün UTC) — varsa; yoksa Football-Data
  const dates = [0, 1, 2].map((i) => new Date(Date.now() + i * 86400_000).toISOString().slice(0, 10));
  // Yurt dışı oranlar hiç çekilmemişse ya da eskiyse: arka planda çek (kota korumalı)
  if (opKey() && (await needsOpSync().catch(() => false))) inBackground(() => syncOddsPapi(analyses).catch(() => null));
  // Önce OddsPapi (Pinnacle), sonra API-Football
  const [opDay, afDays] = await Promise.all([loadOpDay(), afKey() ? Promise.all(dates.map((d) => loadAfDay(d))) : Promise.resolve([])]);
  const afFor = (a: (typeof analyses)[number]) => {
    const m = { home: a.match.home.name, away: a.match.away.name, kickoff: a.match.kickoff };
    return findAfOdds([opDay], m)?.odds ?? findAfOdds(afDays, m)?.odds ?? null;
  };
  const upcoming = analyses.filter((a) => new Date(a.match.kickoff).getTime() > Date.now());
  const withForeign = upcoming.filter((a) => (a.match.source ?? "market") === "market" || afFor(a)).length;
  const all = scanGaps(analyses, min / 100, Date.now(), afFor);
  const matches = all
    .map((g) => ({ ...g, rows: onlyLine ? g.rows.filter(isLineGap) : g.rows }))
    .filter((g) => g.rows.length);
  // açık varsa kanala paylaşımı da dene (bekleme süresi ve şartlar tgGap'te)
  if (all.length) inBackground(() => shareOddsGaps(analyses).catch(() => null));
  if (all.length) inBackground(() => recordAllGaps(analyses).catch(() => 0));
  // Tüm açıkların karnesi (paylaşılmayanlar dahil)
  const allGaps = await loadAllGaps().catch(() => []);
  // ters tercih oranı henüz kaydedilmemişse (eski kayıtlar): iddaa'nın bilinen en erken oranından göster
  {
    const opens = new Map<string, Awaited<ReturnType<typeof loadIddaaOpen>>>();
    for (const p of allGaps) {
      if (p.opp?.odd !== undefined) continue;
      const k = oppositeKey(p.key);
      if (!k) continue;
      const d = trDate(Date.parse(p.kickoff));
      if (d !== trDate(Date.now()) && d !== trDate(Date.now() - 86400_000)) continue;
      if (!opens.has(d)) opens.set(d, await loadIddaaOpen(d).catch(() => ({})));
      let label = k;
      try {
        const df = describe(k, p.home, p.away);
        label = `${df.market} · ${df.selection}`;
      } catch {}
      p.opp = { key: k, label, odd: opens.get(d)?.[p.id]?.l[k] };
    }
  }
  // Açılış çizgi açıkları: iddaa'nın açtığı ana çizgi ↔ yurt dışının açtığı ana çizgi
  const olAll = await loadOpenLineGaps().catch(() => []);
  const olDec = olAll.filter((p) => typeof p.won === "boolean");
  const olWon = olDec.filter((p) => p.won).length;
  const olShow = olAll
    .filter((p) => Date.parse(p.kickoff) > nowMs - 30 * 3600_000)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const today = trDate(Date.now()),
    yday = trDate(Date.now() - 86400_000);
  const kt = gapDaySummary(allGaps, today),
    ky = gapDaySummary(allGaps, yday);
  const lineCount = all.reduce((n, g) => n + g.rows.filter(isLineGap).length, 0);
  // Açık yoksa: iddaa'nın yurt dışına en yakın (en az marjlı) verdiği seçenekler
  const nearest = matches.length
    ? []
    : scanGaps(analyses, -0.08, Date.now(), afFor)
        .map((g) => ({ ...g, rows: g.rows.slice(0, 2) }))
        .slice(0, 10);
  const href = (m: number, c: boolean) => `/oran-acigi?min=${m}${c ? "&cizgi=1" : ""}`;

  return (
    <div className="page-narrow">
      {banner && <div className="notice">⚠ {banner}</div>}
      {q.tg && <div className={`notice ${q.tg === "ok" ? "subtle" : ""}`}>{q.tg === "ok" ? "✓ Kanalda paylaşıldı. Maç bitince sonucu otomatik gönderilecek." : `⚠ ${q.tg}`}</div>}
      <div className="page-head">
        <h1>Oran açığı</h1>
        <span className="muted small">{withForeign} maçta yurt dışı oranı var</span>
      </div>
      <Link href="/pinnacle" className="btn block" style={{ marginBottom: 12 }}>
        🔎 Maç ara · Pinnacle oranlarını gör
      </Link>
      {(kt.found > 0 || ky.found > 0) && (
        <div className="card pad gp-sum">
          {(
            [
              ["Bugün", kt],
              ["Dün", ky],
            ] as const
          ).map(([lab, k]) => (
            <div key={lab} className="learn-row">
              <span>
                <b>{lab}</b> · {k.found} açık bulundu{k.found > k.decided ? ` · ${k.found - k.decided} sonuç bekliyor` : ""}
              </span>
              <span className="gp-sumr">
                <b className={k.decided ? (k.won / k.decided >= 0.5 ? "pos" : "neg") : "muted"}>
                  {k.decided ? `${k.won}/${k.decided} tuttu · %${Math.round((k.won / k.decided) * 100)}` : "—"}
                </b>
                {k.opp.decided > 0 && (
                  <small className={k.opp.won / k.opp.decided >= 0.5 ? "pos" : "neg"}>
                    ↔ Tersi: {k.opp.won}/{k.opp.decided} tuttu · %{Math.round((k.opp.won / k.opp.decided) * 100)}
                    {k.opp.priced > 0 && ` · 100 TL ile ${k.opp.profit >= 0 ? "+" : "−"}${Math.abs(Math.round(k.opp.profit))} TL`}
                  </small>
                )}
              </span>
            </div>
          ))}
          {(kt.opp.decided > 0 || ky.opp.decided > 0) && (
            <p className="muted small" style={{ margin: "4px 0 0" }}>
              ↔ Tersi: açık bulunan tercihin tam tersi oynansaydı (ör. 1.5 Üst yerine 1.5 Alt). Yalnız iki yönlü pazarlarda (Alt/Üst, KG, 1 ↔ X2…)
              hesaplanır; oran, iddaa&apos;nın açık bulunduğu andaki ya da bilinen en erken oranıdır.
            </p>
          )}
          {kt.found > 0 && (
            <details className="gp-all" open>
              <summary>
                Bugünkü {kt.found} açık
                {(() => {
                  const td = allGaps.filter((p) => trDate(Date.parse(p.kickoff)) === today);
                  const cl = td.filter((p) => p.closedAt).length;
                  const op = td.filter((p) => p.open && p.open.gap >= 0).length;
                  return `${cl ? ` · ${cl} kapandı` : ""}${op ? ` · ${op} açılışta da açıktı` : ""}`;
                })()}
              </summary>
              {allGaps
                .filter((p) => trDate(Date.parse(p.kickoff)) === today)
                .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
                .map((p) => {
                  const st = typeof p.won === "boolean" ? (p.won ? "won" : "lost") : Date.parse(p.kickoff) <= Date.now() ? "live" : "wait";
                  const fmtT = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
                  const g = (x: number) => (
                    <b className={x >= 0 ? "pos" : "neg"}>
                      {x >= 0 ? "+" : "−"}%{Math.abs(x * 100).toFixed(1)}
                    </b>
                  );
                  const cols: { t: string; sub: string; v?: { odd: number; fair: number; gap: number } | null }[] = [
                    { t: "Açılış", sub: p.open ? fmtT(p.open.at) : p.open === null ? "yok" : "hesaplanıyor", v: p.open },
                    { t: "Bulunduğunda", sub: fmtT(p.at), v: { odd: p.odd, fair: p.fair, gap: p.gap } },
                    { t: Date.parse(p.kickoff) <= Date.now() ? "Son durum" : "Şimdi", sub: p.cur ? fmtT(p.cur.at) : "—", v: p.cur },
                  ];
                  return (
                    <div key={`${p.id}|${p.key}`} className={`gp-card ${st}`}>
                      <div className="gp-ch">
                        <span className="small muted">
                          {kickoffParts(p.kickoff).time} · {p.league}
                        </span>
                        <span className={`gp-st ${st}`}>
                          {st === "won" ? "✓ Tuttu" : st === "lost" ? "✗ Tutmadı" : st === "live" ? "⏱ Oynanıyor" : "⏳ Bekliyor"}
                          {p.res ? ` · ${p.res.hg}-${p.res.ag}` : ""}
                        </span>
                      </div>
                      <div className="gp-m">
                        <b>{p.home}</b> – <b>{p.away}</b>
                      </div>
                      <div className="gp-sel">
                        {p.label}
                        {p.open && p.open.gap >= 0 && <span className="gp-badge">Açılışta da açık</span>}
                        {st === "wait" && p.cur && <span className={`gp-badge ${p.closedAt ? "cl" : "op"}`}>{p.closedAt ? `Kapandı ${fmtT(p.closedAt)}` : "Hâlâ açık"}</span>}
                      </div>
                      {p.opp && (
                        <div className={`gp-opp ${typeof p.won === "boolean" ? (!p.won ? "won" : "lost") : ""}`}>
                          <span>
                            ↔ Tersi: {p.opp.key.split(":").length === 3 ? `${p.opp.key.split(":")[1].replace(".", ",")} ` : ""}
                            {p.opp.label.split(" · ").pop()}
                          </span>
                          <b>{p.opp.odd ? p.opp.odd.toFixed(2) : "oran yok"}</b>
                          {typeof p.won === "boolean" && <span className="small">{!p.won ? "✓ tuttu" : "✗ tutmadı"}</span>}
                        </div>
                      )}
                      <div className="gp-tbl">
                        <span />
                        {cols.map((c) => (
                          <span key={c.t} className="h">
                            {c.t}
                            <small>{c.sub}</small>
                          </span>
                        ))}
                        <span className="l">iddaa</span>
                        {cols.map((c) => (
                          <span key={c.t} className="gold">{c.v ? c.v.odd.toFixed(2) : "—"}</span>
                        ))}
                        <span className="l">{p.book ?? "Yurt dışı"} adil</span>
                        {cols.map((c) => (
                          <span key={c.t}>{c.v ? c.v.fair.toFixed(2) : "—"}</span>
                        ))}
                        <span className="l">Açık</span>
                        {cols.map((c) => (
                          <span key={c.t}>{c.v ? g(c.v.gap) : "—"}</span>
                        ))}
                      </div>
                      {p.maxGap !== undefined && p.maxGap > p.gap + 0.001 && <div className="small muted">En yüksek görülen açık +%{(p.maxGap * 100).toFixed(1)}</div>}
                      {admin && st === "wait" &&
                        (sharedSet.has(`${p.id}|${p.key}`) ? (
                          <div className="gp-shared small">✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek</div>
                        ) : (
                          <form action={shareGapToChannel} className="gp-share">
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="key" value={p.key} />
                            <input type="hidden" name="back" value={back} />
                            <button className="btn small-btn">📤 Kanalda paylaş</button>
                          </form>
                        ))}
                    </div>
                  );
                })}
              <p className="muted small" style={{ margin: "8px 0 0" }}>
                Açılış: iddaa için sistemin maçı bültende ilk gördüğü an, yurt dışı için şirketin ilk fiyatı. Bulunduğunda: açığın ilk yakalandığı an. Şimdi: son
                kontrol (10 dakikada bir).
              </p>
            </details>
          )}
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Kanalda paylaşılsın paylaşılmasın, sistemin bulduğu her artı açık ilk görüldüğü andaki oranla kaydedilir; maç bitince sonuçlanır.
          </p>
        </div>
      )}
      <div className="card pad gp-ol" id="acilis-cizgi">
        <h2 className="gp-ol-h">📏 Açılış çizgi açıkları</h2>
        <p className="muted small" style={{ margin: "0 0 8px" }}>
          iddaa&apos;nın bir pazarı açtığı <b>ana çizgi</b> ile Pinnacle&apos;ın aynı pazarı açtığı ana çizgi karşılaştırılır (ör. iddaa korneri 10,5&apos;ten,
          Pinnacle 12,5&apos;ten açtıysa iddaa 10,5 Üst yurt dışına göre çok kolay). Ana çizgi: Alt ile Üst oranının en dengeli olduğu çizgi. En az 1 çizgi fark olan ve iddaa&apos;nın açılış oranı yurt dışının adil oranından yüksek olan tercihler listelenir.
          {olDec.length > 0 && (
            <>
              {" "}
              Şimdiye kadar{" "}
              <b className={olWon / olDec.length >= 0.5 ? "pos" : "neg"}>
                {olWon}/{olDec.length} tuttu (%{Math.round((olWon / olDec.length) * 100)})
              </b>
              .
            </>
          )}
        </p>
        {olShow.length === 0 && <div className="muted small">Şu an açılış çizgi açığı yok. Maçlar 10 dakikada bir açılış oranlarıyla taranıyor.</div>}
        {olShow.map((p) => {
          const st = typeof p.won === "boolean" ? (p.won ? "won" : "lost") : Date.parse(p.kickoff) <= nowMs ? "live" : "wait";
          const still = p.now?.odd !== undefined;
          return (
            <div key={`${p.id}|${p.key}`} className={`gp-card ${st}`}>
              <div className="gp-ch">
                <span className="small muted">
                  {kickoffParts(p.kickoff).date} · {kickoffParts(p.kickoff).time} · {p.league}
                </span>
                <span className={`gp-st ${st}`}>
                  {st === "won" ? "✓ Tuttu" : st === "lost" ? "✗ Tutmadı" : st === "live" ? "⏱ Oynanıyor" : "⏳ Bekliyor"}
                  {p.res ? ` · ${p.res.hg}-${p.res.ag}` : ""}
                </span>
              </div>
              <div className="gp-m">
                <b>{p.home}</b> – <b>{p.away}</b>
              </div>
              <div className="gp-sel">
                {p.label} @ {p.odd.toFixed(2)}
                <span className="gp-badge op">{Math.abs(p.diff)} çizgi fark</span>
              </div>
              <div className="gp-tbl ol3">
                <span />
                <span className="h">
                  Açılış<small>{p.what}</small>
                </span>
                <span className="h">
                  {st === "wait" ? "Şimdi" : "Son durum"}
                  <small>{p.now ? new Date(p.now.at).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" }) : "—"}</small>
                </span>
                <span className="l">iddaa çizgisi</span>
                <span className="gold">
                  {fmtLine(p.iddaaOpen.line)}
                  <small className="ol-odds">
                    Ü {p.iddaaOpen.o.toFixed(2)} · A {p.iddaaOpen.u.toFixed(2)}
                  </small>
                </span>
                <span className="gold">
                  {p.now?.iddaa ? fmtLine(p.now.iddaa.line) : "—"}
                  {p.now?.iddaa && (
                    <small className="ol-odds">
                      Ü {p.now.iddaa.o.toFixed(2)} · A {p.now.iddaa.u.toFixed(2)}
                    </small>
                  )}
                </span>
                <span className="l">{p.book ?? "Pinnacle"} çizgisi</span>
                <span>
                  {fmtLine(p.foreignOpen.line)}
                  <small className="ol-odds">
                    Ü {p.foreignOpen.o.toFixed(2)} · A {p.foreignOpen.u.toFixed(2)}
                  </small>
                </span>
                <span>
                  {p.now?.foreign ? fmtLine(p.now.foreign.line) : "—"}
                  {p.now?.foreign && (
                    <small className="ol-odds">
                      Ü {p.now.foreign.o.toFixed(2)} · A {p.now.foreign.u.toFixed(2)}
                    </small>
                  )}
                </span>
                <span className="l">Tercih oranı</span>
                <span className="gold">{p.odd.toFixed(2)}</span>
                <span className="gold">{p.now?.odd ? p.now.odd.toFixed(2) : "—"}</span>
                <span className="l">Tercih açığı</span>
                <span>
                  <b className={p.gap >= 0 ? "pos" : "neg"}>
                    {p.gap >= 0 ? "+" : "−"}%{Math.abs(p.gap * 100).toFixed(1)}
                  </b>
                </span>
                <span>
                  {p.now?.gap !== undefined ? (
                    <b className={p.now.gap >= 0 ? "pos" : "neg"}>
                      {p.now.gap >= 0 ? "+" : "−"}%{Math.abs(p.now.gap * 100).toFixed(1)}
                    </b>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
              <div className="small muted">
                Yurt dışına göre tutma ihtimali %{Math.round(p.pForeign * 100)}
                {st === "wait" && p.now && !still && " · iddaa bu çizgiyi artık vermiyor"}
                {st === "wait" && !p.now && " · şimdiki durum bir sonraki kontrolde (10 dk) gelir"}
              </div>
              {admin &&
                st === "wait" &&
                still &&
                (sharedSet.has(`${p.id}|${p.key}`) ? (
                  <div className="gp-shared small">✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek</div>
                ) : (
                  <form action={shareOpenLineToChannel} className="gp-share">
                    <input type="hidden" name="id" value={p.id} />
                    <input type="hidden" name="key" value={p.key} />
                    <button className="btn small-btn">📤 Kanalda paylaş</button>
                  </form>
                ))}
            </div>
          );
        })}
      </div>
      <p className="muted small rule-note">
        iddaa&apos;nın oranı ya da çizgisi ile yurt dışı bahis şirketlerinin (Pinnacle, Betfair, Bet365… marjı atılmış) beklentisi arasındaki fark.{" "}
        <b>Açık</b> = iddaa oranı × yurt dışı ihtimali − 1; artıysa iddaa yurt dışının adil oranından yüksek veriyor. <b>📏 Çizgi açığı</b>: iddaa aynı
        oranı yurt dışının vereceğinden daha kolay bir çizgide veriyor. <b>Doğrudan</b>: yurt dışında aynı çizgi/seçenek birebir var;{" "}
        <b>türetilmiş</b>: yurt dışının başka çizgilerinden hesaplandı (gol, korner, kart dağılımı).
      </p>

      <div className="daytabs gp-tabs" role="tablist">
        {MINS.map((m) => (
          <Link key={m} href={href(m, onlyLine)} className={m === min ? "on" : ""} role="tab" aria-selected={m === min}>
            Açık ≥ %{m}
          </Link>
        ))}
      </div>
      <div className="seg" style={{ marginBottom: 14 }}>
        <Link href={href(min, false)} className={!onlyLine ? "on" : ""}>
          Tüm açıklar
        </Link>
        <Link href={href(min, true)} className={onlyLine ? "on" : ""}>
          📏 Yalnız çizgi açığı ({lineCount})
        </Link>
      </div>

      <div className="oa-list">
        {matches.map((g) => {
          const k = kickoffParts(g.a.match.kickoff);
          return (
            <section key={g.a.match.id} id={`m-${g.a.match.id}`} className="card oa-row">
              <div className="oa-top">
                <span className="muted small">
                  {k.date} · {k.time} · {g.a.match.league}
                </span>
                <span className="muted small">{g.reference}</span>
              </div>
              <Link href={`/mac/${g.a.match.id}`} className="oa-match">
                {g.a.match.home.name} <span className="vs">vs</span> {g.a.match.away.name}
              </Link>
              {Number.isFinite(g.expectedGoals) && (
                <div className="muted small">Yurt dışına göre beklenen toplam gol {g.expectedGoals.toFixed(2).replace(".", ",")}</div>
              )}
              {g.rows.slice(0, 6).map((r) => (
                <GapLine key={r.key} r={r} sh={{ admin, matchId: g.a.match.id, shared: sharedSet.has(`${g.a.match.id}|${r.key}`), back, started: Date.parse(g.a.match.kickoff) <= nowMs }} />
              ))}
            </section>
          );
        })}
        {nearest.length > 0 && (
          <>
            <div className="notice subtle">
              Şu an bu eşikte açık yok: iddaa yurt dışından düşük oran veriyor (marjı genelde %10–15). Aşağıda iddaa&apos;nın yurt dışına <b>en yakın</b>{" "}
              verdiği seçenekler var; bunlar artı değil, sadece en az kayıplı olanlar.
            </div>
            {nearest.map((g) => {
              const k = kickoffParts(g.a.match.kickoff);
              return (
                <section key={g.a.match.id} id={`m-${g.a.match.id}`} className="card oa-row">
                  <div className="oa-top">
                    <span className="muted small">
                      {k.date} · {k.time} · {g.a.match.league}
                    </span>
                    <span className="muted small">{g.reference}</span>
                  </div>
                  <Link href={`/mac/${g.a.match.id}`} className="oa-match">
                    {g.a.match.home.name} <span className="vs">vs</span> {g.a.match.away.name}
                  </Link>
                  {g.rows.map((r) => (
                    <GapLine key={r.key} r={r} sh={{ admin, matchId: g.a.match.id, shared: sharedSet.has(`${g.a.match.id}|${r.key}`), back, started: Date.parse(g.a.match.kickoff) <= nowMs }} />
                  ))}
                </section>
              );
            })}
          </>
        )}
        {!matches.length && !nearest.length && (
          <div className="card pad empty">
            {withForeign === 0
              ? "Şu an yurt dışı oranı olan yaklaşan maç yok. Yurt dışı oranlar zamanlayıcıyla kademeli çekilir; biraz sonra tekrar bak."
              : "Bu ölçütte açık yok. Eşiği düşürmeyi dene."}
          </div>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 16 }}>
        Kaynak: OddsPapi (Pinnacle: gol, ilk yarı, takım golleri, korner), API-Football ve Football-Data. Taç pazarı yurt dışı kaynakta yok. Yurt dışı oranlar zamanlayıcıyla birkaç saatte bir
        güncellenir (ücretsiz plan günlük istek sınırı).
      </p>
    </div>
  );
}
