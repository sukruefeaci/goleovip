import AutoRefresh from "@/components/AutoRefresh";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { inBackground } from "@/lib/background";
import { telegramConfig } from "@/lib/telegram";
import { trDate } from "@/lib/tracking";
import { ensureKupons, KUPON_HOUR, kuponStats, loadKuponDay, settleKupons, type Kupon, type KuponDay } from "@/lib/kupon";
import { rebuildKupons, shareKuponToChannel } from "./actions";

export const dynamic = "force-dynamic";

const tm = (iso: string) => new Date(iso).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("tr-TR", { day: "2-digit", month: "long", weekday: "long" });
const tl = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x))} TL`;

function KuponCard({ k, i, date, admin }: { k: Kupon; i: number; date: string; admin: boolean }) {
  const st = k.won === true ? "won" : k.won === false ? "lost" : "";
  const started = k.legs.some((l) => Date.parse(l.kickoff) <= Date.now());
  return (
    <section className={`card kp-card ${st}`}>
      <div className="kp-head">
        <b>Kupon {i + 1}</b>
        <span className={`kp-st ${st}`}>{k.won === true ? "✓ Tuttu" : k.won === false ? "✗ Yattı" : k.won === null ? "Belirsiz" : started ? "⏱ Oynanıyor" : "⏳ Bekliyor"}</span>
      </div>
      {k.legs.map((l) => (
        <div key={l.id} className={`kp-leg ${l.won === true ? "won" : l.won === false ? "lost" : ""}`}>
          <div className="small muted">
            {tm(l.kickoff)} · {l.league}
          </div>
          <div className="kp-m">
            <b>{l.home}</b> – <b>{l.away}</b>
            {l.res && <span className="kp-sc">{l.res.hg}-{l.res.ag}</span>}
          </div>
          <div className="kp-pick">
            <span>
              {l.market} · <b>{l.selection}</b>
            </span>
            <b className="gold">{l.odd.toFixed(2)}</b>
            {l.won === true && <span className="pos small">✓</span>}
            {l.won === false && <span className="neg small">✗</span>}
          </div>
        </div>
      ))}
      <div className="kp-total">
        <span>Toplam oran</span>
        <b className="gold">{k.odd.toFixed(2)}</b>
      </div>
      {admin &&
        (k.sharedAt ? (
          <div className="gp-shared small">✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek</div>
        ) : !started ? (
          <form action={shareKuponToChannel}>
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="i" value={i} />
            <button className="btn primary block">📤 Kanalda paylaş</button>
          </form>
        ) : null)}
    </section>
  );
}

function Day({ d, admin, title }: { d: KuponDay; admin: boolean; title: string }) {
  return (
    <>
      <h2 className="kp-day">
        {title} <span className="muted small">{dayLabel(d.date)}</span>
      </h2>
      {d.kupons.map((k, i) => (
        <KuponCard key={i} k={k} i={i} date={d.date} admin={admin} />
      ))}
      {d.note && <div className="notice subtle">{d.note}</div>}
    </>
  );
}

export default async function CouponPage({ searchParams }: { searchParams: Promise<{ tg?: string }> }) {
  const q = await searchParams;
  const admin = isAdmin(await currentUser()) && !!telegramConfig();
  const now = Date.now();
  const today = trDate(now),
    yday = trDate(now - 86400_000);
  const { analyses, banner } = await loadAnalyses();
  const [td, yd] = await Promise.all([settleKupons(today).then((d) => d ?? ensureKupons(analyses, now)), settleKupons(yday).then((d) => d ?? loadKuponDay(yday))]);
  const [w7, all] = await Promise.all([kuponStats(7, now), kuponStats(0, now)]);
  if (!td) inBackground(() => ensureKupons(analyses).then(() => undefined).catch(() => undefined));
  const hour = Number(new Date(now + 3 * 3600_000).toISOString().slice(11, 13));

  return (
    <div className="page-narrow">
      {banner && <div className="notice">⚠ {banner}</div>}
      <AutoRefresh seconds={120} />
      {q.tg && (
        <div className={`notice ${q.tg === "ok" || q.tg === "yeni" ? "subtle" : ""}`}>
          {q.tg === "ok" ? "✓ Kupon kanalda paylaşıldı. Maçlar bitince sonucu otomatik gönderilecek." : q.tg === "yeni" ? "✓ Bugünün kuponları oluşturuldu." : `⚠ ${q.tg}`}
        </div>
      )}
      <div className="page-head">
        <h1>🎟️ Günün kuponları</h1>
      </div>
      <p className="muted small rule-note">
        Bugünün maçlarından, yurt dışına (Pinnacle) göre birlikte tutma ihtimali en yüksek iki maç. Toplam oran 1.90–2.20, iki kuponda farklı maçlar.
        Kuponlar her sabah {String(KUPON_HOUR).padStart(2, "0")}:00&apos;dan sonra bir kez oluşur ve gün boyu değişmez.
      </p>

      <div className="card pad kp-stats">
        {(
          [
            ["Son 7 gün", w7],
            ["Tümü", all],
          ] as const
        ).map(([lab, s]) => (
          <div key={lab} className="learn-row">
            <span>
              <b>{lab}</b> · {s.total} kupon{s.total > s.decided ? ` · ${s.total - s.decided} sonuç bekliyor` : ""}
            </span>
            <span className="gp-sumr">
              <b className={s.decided ? (s.won / s.decided >= 0.5 ? "pos" : "neg") : "muted"}>
                {s.decided ? `${s.won}/${s.decided} tuttu · %${Math.round((s.won / s.decided) * 100)}` : "—"}
              </b>
              {s.decided > 0 && (
                <small className={s.profit >= 0 ? "pos" : "neg"}>
                  100 TL ile {tl(s.profit)} · maç bazında {s.legsWon}/{s.legs}
                </small>
              )}
            </span>
          </div>
        ))}
      </div>

      {td ? (
        <Day d={td} admin={admin} title="Bugün" />
      ) : (
        <div className="card pad empty">
          {hour < KUPON_HOUR ? `Bugünün kuponları saat ${String(KUPON_HOUR).padStart(2, "0")}:00'dan sonra hazırlanır.` : "Kuponlar hazırlanıyor, birazdan yenile."}
        </div>
      )}
      {admin && (!td || !td.kupons.some((k) => k.sharedAt)) && (
        <form action={rebuildKupons} style={{ marginTop: 10 }}>
          <button className="btn block">🔁 Bugünün kuponlarını {td ? "yeniden " : "şimdi "}oluştur</button>
        </form>
      )}
      {yd && yd.kupons.length > 0 && <Day d={yd} admin={false} title="Dün" />}
    </div>
  );
}
