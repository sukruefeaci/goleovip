import { fmtDate, isActive, karneOf, loadAbone, loadAboneKupons, loadCodes, loadDuyurular, limitOf } from "@/lib/asistan/abone";
import { botUsername } from "@/lib/asistan/bot";
import { trDate } from "@/lib/tracking";
import { cancelAboneAction, changeAboneLimit, createAboneCode, removeAboneCode, sendDuyuru } from "./actions";

/** Admin: süreli bot kullanıcıları, kod üretme ve duyuru */
export default async function Aboneler({ yeni }: { yeni?: string }) {
  const [users, codes, duyurular, bot] = await Promise.all([loadAbone(), loadCodes(), loadDuyurular(), botUsername()]);
  const now = Date.now();
  const today = trDate(now);
  const list = await Promise.all(
    Object.values(users)
      .sort((a, b) => b.end.localeCompare(a.end))
      .map(async (u) => ({ u, s: karneOf(await loadAboneKupons(u.chat)) })),
  );
  const unused = codes.filter((c) => !c.usedBy).reverse();
  const active = list.filter((x) => isActive(x.u, now)).length;
  const [code, days, lim] = (yeni ?? "").split("|");
  const left = (end: string) => {
    const ms = Date.parse(end) - now;
    if (ms <= 0) return "bitti";
    const d = Math.floor(ms / 86400_000);
    return d >= 1 ? `${d} gün kaldı` : `${Math.ceil(ms / 3600_000)} saat kaldı`;
  };

  return (
    <>
      <section className="card pad adm" id="aboneler">
        <h2 className="card-title">👥 Bot kullanıcıları</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Süre seç, kod üret, kullanıcıya ver. Kullanıcı kodu botta yazınca süre o an başlar. Kullanıcı yalnız şunları yapabilir: günlük hakkı kadar kupon, açık oranlar, açılış çizgi açıkları, kendi karnesi. Kuponların sonucu maç bitince kullanıcıya otomatik gider.
        </p>

        {code && (
          <div className="notice subtle" style={{ marginTop: 10 }}>
            ✅ {days} gün · günde {lim} kupon hakkı olan kod hazır. Kullanıcıya bunu ver:
            <br />
            <code style={{ fontSize: 22 }}>{code}</code>
            {bot && (
              <>
                <br />
                ya da tek tık bağlantı: <code>https://t.me/{bot}?start={code}</code>
              </>
            )}
          </div>
        )}

        <form action={createAboneCode} style={{ marginTop: 10, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select name="days" defaultValue="30" style={{ flex: "1 1 120px" }}>
              <option value="1">1 gün</option>
              <option value="7">1 hafta</option>
              <option value="30">1 ay</option>
              <option value="90">3 ay</option>
              <option value="180">6 ay</option>
              <option value="365">1 yıl</option>
            </select>
            <input name="custom" type="number" min={1} max={365} placeholder="ya da gün sayısı" style={{ flex: "1 1 120px" }} />
          </div>
          <label className="small" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            Günlük kupon hakkı
            <input name="limit" type="number" min={1} max={100} defaultValue={2} required style={{ width: 90 }} />
          </label>
          <input name="note" placeholder="Not (ör. kullanıcının adı) — isteğe bağlı" maxLength={60} />
          <button className="btn primary block">🔑 Kod üret</button>
        </form>

        <h3 style={{ marginTop: 18 }}>
          Kullanıcılar <span className="muted small">({active} aktif / {list.length})</span>
        </h3>
        {!list.length && <p className="muted small">Henüz kullanıcı yok.</p>}
        <div style={{ display: "grid", gap: 8 }}>
          {list.map(({ u, s }) => {
            const on = isActive(u, now);
            const code = codes.find((c) => c.code === u.code);
            return (
              <div key={u.chat} className="card pad" style={{ padding: 10, opacity: on ? 1 : 0.6 }}>
                <div className="adm-status" style={{ margin: 0 }}>
                  <span className={`adm-dot ${on ? "on" : "off"}`} aria-hidden />
                  <b>{u.name ?? "İsimsiz"}</b>
                  {u.username && <span className="muted small">@{u.username}</span>}
                  {code?.note && <span className="muted small">· {code.note}</span>}
                </div>
                <div className="small" style={{ marginTop: 4 }}>
                  {fmtDate(u.start)} → {fmtDate(u.end)} · <b className={on ? "pos" : "neg"}>{u.cancelled && !on ? "iptal edildi" : left(u.end)}</b>
                </div>
                <div className="small muted" style={{ marginTop: 2 }}>
                  Bugün kupon: {u.daily?.date === today ? u.daily.n : 0}/{limitOf(u)} · Toplam: {s.toplam} · Tutan {s.tutan} · Yatan {s.yatan} · Bekleyen {s.bekleyen}
                  {u.lastSeen ? ` · Son: ${fmtDate(u.lastSeen)}` : ""}
                </div>
                <form action={changeAboneLimit} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                  <span className="small">Günlük kupon hakkı</span>
                  <input type="hidden" name="chat" value={u.chat} />
                  <input name="limit" type="number" min={1} max={100} defaultValue={limitOf(u)} required style={{ width: 80 }} />
                  <button className="btn" style={{ padding: "4px 10px" }}>Kaydet</button>
                </form>
                {on && (
                  <form action={cancelAboneAction} style={{ marginTop: 6 }}>
                    <input type="hidden" name="chat" value={u.chat} />
                    <button className="btn block" style={{ padding: "4px 10px", color: "var(--neg, #e5484d)" }}>⛔ Üyeliği iptal et</button>
                  </form>
                )}
              </div>
            );
          })}
        </div>

        {!!unused.length && (
          <>
            <h3 style={{ marginTop: 18 }}>Kullanılmamış kodlar</h3>
            <div style={{ display: "grid", gap: 6 }}>
              {unused.map((c) => (
                <form key={c.code} action={removeAboneCode} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <code>{c.code}</code>
                  <span className="small muted" style={{ flex: 1 }}>
                    {c.days} gün · günde {limitOf(c)} kupon{c.note ? ` · ${c.note}` : ""} · {fmtDate(c.at)}
                  </span>
                  <input type="hidden" name="code" value={c.code} />
                  <button className="btn" style={{ padding: "4px 10px" }}>Sil</button>
                </form>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card pad adm" id="duyuru">
        <h2 className="card-title">📢 Duyuru</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Yazdığın mesaj botta tüm aktif kullanıcılara ({active} kişi) gider.
        </p>
        <form action={sendDuyuru} style={{ display: "grid", gap: 8 }}>
          <textarea name="text" rows={4} required maxLength={3500} placeholder="Duyuru metni…" />
          <button className="btn primary block">📢 Herkese gönder</button>
        </form>
        {!!duyurular.length && (
          <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
            {duyurular
              .slice(-5)
              .reverse()
              .map((d) => (
                <div key={d.at} className="small">
                  <span className="muted">
                    {fmtDate(d.at)} · {d.n} kişi:
                  </span>{" "}
                  {d.text.length > 120 ? `${d.text.slice(0, 120)}…` : d.text}
                </div>
              ))}
          </div>
        )}
      </section>
    </>
  );
}
