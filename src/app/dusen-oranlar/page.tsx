import Link from "next/link";
import AutoRefresh from "@/components/AutoRefresh";
import { kickoffParts } from "@/lib/format";
import {
  DROP_MIN,
  DROP_MIN_STAT,
  iddaaStillHigh,
  isLowerLeague,
  loadDrops,
  type DropRow,
} from "@/lib/drops";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { telegramConfig } from "@/lib/telegram";
import { loadManual } from "@/lib/tgManual";
import { shareDropToChannel } from "./actions";

export const dynamic = "force-dynamic";

const pct = (x: number) => `%${(x * 100).toFixed(1).replace(".", ",")}`;
const FILTERS = [
  { id: "hepsi", label: "Hepsi" },
  { id: "iddaa", label: "🎯 iddaa yüksek" },
  { id: "sert", label: "🔥 %20+" },
  { id: "alt", label: "🔻 Alt ligler" },
] as const;
type F = (typeof FILTERS)[number]["id"];
const MARKETS = [
  { id: "hepsi", label: "Tüm pazarlar" },
  { id: "sonuc", label: "Sonuç" },
  { id: "gol", label: "Gol" },
  { id: "korner", label: "Korner" },
  { id: "kart", label: "Kart" },
] as const;
type M = (typeof MARKETS)[number]["id"];
const catOf = (r: DropRow): M => {
  const c =
    r.cat ??
    (/^(cor|hcor|acor):/.test(r.key)
      ? "Korner"
      : r.key.startsWith("card:")
        ? "Kart"
        : /^(1x2|dc):/.test(r.key)
          ? "Sonuç"
          : "Gol");
  return c === "Korner"
    ? "korner"
    : c === "Kart"
      ? "kart"
      : c === "Sonuç"
        ? "sonuc"
        : "gol";
};
const hrefOf = (f: string, m: string) => {
  const p = new URLSearchParams({
    ...(f !== "hepsi" ? { f } : {}),
    ...(m !== "hepsi" ? { m } : {}),
  }).toString();
  return `/dusen-oranlar${p ? `?${p}` : ""}`;
};

function Row({
  r,
  admin,
  shared,
  back,
}: {
  r: DropRow;
  admin: boolean;
  shared: boolean;
  back: string;
}) {
  const k = kickoffParts(r.kickoff);
  const hi = iddaaStillHigh(r);
  const idDrop =
    r.iddaaOpen && r.iddaaNow ? 1 - r.iddaaNow / r.iddaaOpen : undefined;
  return (
    <div className={`dr-card ${hi ? "hi" : ""}`} id={`d-${r.id}`}>
      <div className="gp-ch">
        <span className="small muted">
          {k.date} · {k.time} · {r.comp ?? r.league}
          {isLowerLeague(r) && <span className="dr-low"> alt lig</span>}
        </span>
        <span className="dr-drop">↓ {pct(r.drop)}</span>
      </div>
      <div className="gp-m">
        <Link href={`/mac/${r.id}`}>
          <b>{r.home}</b> – <b>{r.away}</b>
        </Link>
      </div>
      <div className="gp-sel">
        {r.market} · <b>{r.selection}</b>
        {hi && <span className="gp-badge op">iddaa hâlâ yüksek</span>}
      </div>
      <div className="dr-tbl">
        <span />
        <span className="h">Açılış</span>
        <span className="h">Şimdi</span>
        <span className="h">Değişim</span>
        <span className="l">Pinnacle</span>
        <span>{r.pinOpen.toFixed(2)}</span>
        <span>{r.pinNow.toFixed(2)}</span>
        <span className="neg">↓ {pct(r.drop)}</span>
        <span className="l">iddaa</span>
        <span className="gold">
          {r.iddaaOpen ? r.iddaaOpen.toFixed(2) : "—"}
        </span>
        <span className="gold">
          {r.iddaaNow ? r.iddaaNow.toFixed(2) : "yok"}
        </span>
        <span>
          {idDrop === undefined ? (
            "—"
          ) : idDrop > 0.005 ? (
            <span className="neg">↓ {pct(idDrop)}</span>
          ) : idDrop < -0.005 ? (
            <span className="pos">↑ {pct(-idDrop)}</span>
          ) : (
            "aynı"
          )}
        </span>
      </div>
      {admin &&
        r.iddaaNow &&
        (shared ? (
          <div className="gp-shared small">
            ✓ Kanalda paylaşıldı · sonucu otomatik gönderilecek
          </div>
        ) : (
          <form action={shareDropToChannel} className="gp-share">
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="key" value={r.key} />
            <input type="hidden" name="back" value={back} />
            <button className="btn small-btn">📤 Kanalda paylaş</button>
          </form>
        ))}
      {r.fair !== undefined && r.gap !== undefined && (
        <div className="small muted">
          Pinnacle şimdiki adil oranı {r.fair.toFixed(2)} · iddaa açığı{" "}
          <b className={r.gap >= 0 ? "pos" : "neg"}>
            {r.gap >= 0 ? "+" : "−"}
            {pct(Math.abs(r.gap))}
          </b>
        </div>
      )}
    </div>
  );
}

export default async function DropsPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; m?: string; tg?: string }>;
}) {
  const q = await searchParams;
  const admin = isAdmin(await currentUser()) && !!telegramConfig();
  const sharedSet = admin
    ? new Set((await loadManual()).map((p) => `${p.id}|${p.key}`))
    : new Set<string>();
  const f: F = FILTERS.some((x) => x.id === q.f) ? (q.f as F) : "hepsi";
  const mk: M = MARKETS.some((x) => x.id === q.m) ? (q.m as M) : "hepsi";
  const snap = await loadDrops();
  const now = Date.now();
  const all = (snap?.rows ?? []).filter((r) => Date.parse(r.kickoff) > now);
  const byF = all.filter((r) =>
    f === "iddaa"
      ? iddaaStillHigh(r)
      : f === "sert"
        ? r.drop >= 0.2
        : f === "alt"
          ? isLowerLeague(r)
          : true,
  );
  const rows = byF.filter((r) => mk === "hepsi" || catOf(r) === mk);
  const mCount = (m: M) =>
    byF.filter((r) => m === "hepsi" || catOf(r) === m).length;
  const hiCount = all.filter(iddaaStillHigh).length;
  const back = hrefOf(f, mk);
  const at = snap
    ? new Date(snap.at).toLocaleTimeString("tr-TR", {
        timeZone: "Europe/Istanbul",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="page-narrow">
      <AutoRefresh seconds={300} />
      {q.tg && (
        <div className={`notice ${q.tg === "ok" ? "subtle" : ""}`}>
          {q.tg === "ok"
            ? "✓ Kanalda paylaşıldı. Maç bitince sonucu otomatik gönderilecek."
            : `⚠ ${q.tg}`}
        </div>
      )}
      <div className="page-head">
        <h1>Düşen oranlar</h1>
        <span className="muted small">
          {at ? `Son tarama ${at}` : "Henüz tarama yok"}
        </span>
      </div>
      <p className="muted small rule-note">
        Pinnacle&apos;da açılıştan bu yana fiyatı en az{" "}
        {pct(DROP_MIN).replace(",0", "")} (korner ve kartta{" "}
        {pct(DROP_MIN_STAT).replace(",0", "")}) düşen tercihler.{" "}
        <b>🔻 Alt ligler</b>: büyük ligler ve Avrupa kupaları dışındaki, daha az
        bilinen ve az oynanan maçlar. Bu kadar düşüş çoğu zaman bilgili paranın
        ya da bir haberin (sakatlık, kadro, hava) işaretidir.{" "}
        <b>🎯 iddaa hâlâ yüksek</b>: iddaa bu tercihi Pinnacle&apos;ın şimdiki
        adil oranından yüksek veriyor, yani düşüşü henüz takip etmemiş. Oran
        düştü diye tercih kesin tutmaz; düşen oran yalnız ihtimalin arttığını
        gösterir.
      </p>
      {snap && (
        <div className="muted small" style={{ marginBottom: 10 }}>
          {snap.total} maçta yurt dışı oranı var, {snap.covered} maçın açılış
          oranı biliniyor. Açılış oranları kademeli çekilir; liste gün içinde
          dolar.
        </div>
      )}
      <div className="daytabs gp-tabs dr-tabs" role="tablist">
        {FILTERS.map((x) => (
          <Link
            key={x.id}
            href={hrefOf(x.id, mk)}
            className={x.id === f ? "on" : ""}
            role="tab"
            aria-selected={x.id === f}
          >
            {x.label}
            {x.id === "iddaa" && hiCount ? (
              <small>{hiCount} tercih</small>
            ) : null}
          </Link>
        ))}
      </div>
      <div className="dr-chips">
        {MARKETS.map((x) => (
          <Link
            key={x.id}
            href={hrefOf(f, x.id)}
            className={x.id === mk ? "on" : ""}
          >
            {x.label} <span>{mCount(x.id)}</span>
          </Link>
        ))}
      </div>
      <div className="oa-list">
        {rows.slice(0, 120).map((r) => (
          <Row
            key={`${r.id}|${r.key}`}
            r={r}
            admin={admin}
            shared={sharedSet.has(`${r.id}|${r.key}`)}
            back={back}
          />
        ))}
        {!rows.length && (
          <div className="card pad empty">
            {!snap
              ? "Tarama henüz yapılmadı; zamanlayıcı 15 dakikada bir tarar."
              : f === "iddaa"
                ? "Şu an iddaa'nın geride kaldığı düşen oran yok."
                : "Bu ölçütte düşen oran yok."}
          </div>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 16 }}>
        Kaynak: OddsPapi (Pinnacle açılış = ilk fiyat, şimdi = son çekilen
        fiyat; lig başına 2–6 saatte bir yenilenir). iddaa açılış = sistemin
        maçı bültende ilk gördüğü an.
      </p>
    </div>
  );
}
