import { currentUser } from "@/lib/auth/current";
import { adminEmails, isAdmin } from "@/lib/admin";
import { getStore } from "@/lib/auth/store";
import { isTelegramEnabled, telegramConfig, telegramSettings } from "@/lib/telegram";
import { KIND_LABEL, parseKind, SCOPE_LABEL, sharedStats, type StatsKind, type StatsScope } from "@/lib/tgStats";
import { gapLastResult } from "@/lib/tgGap";
import { setupAsistan, unlinkAsistan, clearChannelNow, sendGapResultsNow, toggleChannel, saveGapSettings, shareDonusAdmin, shareStats } from "./actions";
import { donusShared } from "@/lib/tgDonus";
import ManualShare from "./ManualShare";
import Aboneler from "./Aboneler";
import { linkedChat } from "@/lib/asistan/memory";
import { geminiKey } from "@/lib/asistan/bot";
import RescanButton from "./RescanButton";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // yeniden tarama ~30 istek sürebilir

const SCOPES = Object.keys(SCOPE_LABEL) as StatsScope[];

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string; d?: string; t?: string; q?: string; mac?: string; canli?: string; asistan?: string; abonekod?: string }> }) {
  const user = await currentUser();
  if (!isAdmin(user)) {
    return (
      <div className="page-narrow">
        <h1>Admin paneli</h1>
        <div className="card pad">
          {adminEmails().length === 0 ? (
            <>
              <p style={{ marginTop: 0 }}>Admin henüz tanımlı değil.</p>
              <p className="muted small">
                Vercel → Settings → Environment Variables bölümüne <code>ADMIN_EMAILS</code> adında bir ayar ekleyip değerine siteye giriş yaptığın
                e-posta adresini yaz, sonra Redeploy yap.
              </p>
            </>
          ) : (
            <p style={{ margin: 0 }}>Bu sayfayı yalnız admin görebilir.</p>
          )}
        </div>
      </div>
    );
  }

  const { ok, err, d, t, q, mac, canli, asistan, abonekod } = await searchParams;
  const pk = parseKind(t);
  const kind: StatsKind = pk === "canli" || pk === "mac" ? "acik" : pk;
  const scope: StatsScope = d && d in SCOPE_LABEL ? (d as StatsScope) : "bugun";
  const cfg = telegramConfig();
  const tracking = !!getStore();
  const gapLast = await gapLastResult();
  const donusDone = cfg ? await donusShared().catch(() => false) : false;
  const asLinked = await linkedChat();
  const hasGemini = !!geminiKey();
  const [enabled, st, set] = await Promise.all([isTelegramEnabled(), tracking ? sharedStats(scope, Date.now(), kind).catch((e) => (console.error("Admin istatistik:", e), null)) : Promise.resolve(null), telegramSettings()]);
  const p = st?.pnl;

  return (
    <div className="page-narrow">
      <div className="page-head">
        <h1>Admin paneli</h1>
      </div>
      {ok && <div className="notice subtle">✓ {ok}</div>}
      {err && <div className="notice">⚠ {err}</div>}

      {cfg && (
        <section className="card pad adm">
          <h2 className="card-title">📢 Kanal paylaşımları</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Kanala otomatik giden oran açığı paylaşımını buradan aç/kapat. Kapalıyken sonuç (kazandı/kaybetti) mesajları da gitmez. Dönüş ve günün tercihi paylaşımlarını aşağıdan elle yaparsın.
          </p>
          {(
            [
              ["acik", "🔍 Oran açıkları", set.gap.enabled],
            ] as [string, string, boolean][]
          ).map(([k, label, on]) => {
            const live = on && enabled;
            return (
              <form key={k} action={toggleChannel} className="ch-row">
                <input type="hidden" name="kind" value={k} />
                <input type="hidden" name="on" value={live ? "0" : "1"} />
                <span className={`adm-dot ${live ? "on" : "off"}`} aria-hidden />
                <b>{label}</b>
                <span className={`small ${live ? "pos" : "muted"}`}>{live ? "Açık" : "Kapalı"}</span>
                <button className={`btn ${live ? "danger" : "primary"}`}>{live ? "Kapat" : "Aç"}</button>
              </form>
            );
          })}
          <form action={clearChannelNow} className="ch-clear">
            <label className="adm-check">
              <input name="confirm" type="checkbox" />
              <span>Kanaldaki tüm gönderileri silmek istediğimi onaylıyorum (geri alınamaz)</span>
            </label>
            <button className="btn danger block">🧹 Kanalı temizle</button>
            <p className="muted small" style={{ marginBottom: 0 }}>
              Bot, kanaldaki son 48 saatlik tüm gönderileri siler. Telegram 48 saatten eski mesajların bot tarafından silinmesine izin vermez; onları Telegram
              uygulamasından elle silebilirsin. Botun kanalda &quot;Mesajları sil&quot; yetkisi olmalı.
            </p>
          </form>
        </section>
      )}

      {cfg && (
        <section className="card pad adm" id="asistan">
          <h2 className="card-title">🤖 Kişisel asistan (Telegram)</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Sana özel Telegram asistanı: istediğin zaman kupon yapar, söylediğin tercihleri hatırlar, kuponların sonuçlarından öğrenir ve &quot;şu maçı şu
            tercihten paylaş&quot; dediğinde kanalda paylaşır.
          </p>
          <div className="adm-status">
            <span className={`adm-dot ${asLinked ? "on" : "off"}`} aria-hidden />
            <b>{asLinked ? `Bağlı${asLinked.name ? ` · ${asLinked.name}` : ""}` : "Bağlı değil"}</b>
            <span className={`small ${hasGemini ? "pos" : "neg"}`}>{hasGemini ? "Yapay zekâ anahtarı var" : "GEMINI_API_KEY eksik (Vercel ortam değişkeni)"}</span>
          </div>
          {asistan && (
            <div className="notice subtle" style={{ marginTop: 10 }}>
              Telegram&apos;da {asistan.split("|")[1] ? <b>@{asistan.split("|")[1]}</b> : "botuna"} şunu yaz (15 dakika geçerli):<br />
              <code style={{ fontSize: 20 }}>/bagla {asistan.split("|")[0]}</code>
            </div>
          )}
          <form action={setupAsistan} style={{ marginTop: 10 }}>
            <button className="btn primary block">{asLinked ? "🔁 Yeniden kur / yeni kod al" : "🤖 Asistanı kur ve bağlama kodu al"}</button>
          </form>
          {asLinked && (
            <form action={unlinkAsistan} style={{ marginTop: 8 }}>
              <button className="btn block">Bağlantıyı kaldır</button>
            </form>
          )}
        </section>
      )}

      {cfg && tracking && <Aboneler yeni={abonekod} />}

      {cfg && <ManualShare q={q} mac={mac} canli={canli} />}

      {cfg && (
        <section className="card pad adm" id="donus">
          <h2 className="card-title">🔄 Dönüş paylaşımı</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Bugünün Dönüş seçimlerini tek görselde &quot;DÖNÜŞ BEKLİYORUZ&quot; başlığıyla kanalda paylaşır. Günde bir kez.
          </p>
          <form action={shareDonusAdmin}>
            <button className="btn primary block" disabled={donusDone}>
              {donusDone ? "✓ Bugün paylaşıldı" : "📤 Dönüş Bekliyoruz görselini paylaş"}
            </button>
          </form>
          <p className="muted small" style={{ marginBottom: 0 }}>
            Seçimleri ve oranı düşen 1/2 · 2/1 maçlarını <a href="/donus">Dönüş</a> sayfasında görebilirsin.
          </p>
        </section>
      )}

      {cfg && (
        <section className="card pad adm">
          <h2 className="card-title">🔍 Oran açığı paylaşımı</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            iddaa oranı yurt dışının (Pinnacle) adil oranının üstüne çıkınca &quot;ORAN AÇIĞI YAKALANDI&quot; görseli kanala gider. Her maç-seçenek bir kez,
            en büyük açık önce. Üstteki &quot;Kanal paylaşımları&quot; düğmesiyle de açılıp kapanır.
          </p>
          <form action={saveGapSettings} className="adm-form" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
            <label className="adm-check">
              <input name="enabled" type="checkbox" defaultChecked={set.gap.enabled} />
              <span>Oran açıklarını kanalda paylaş</span>
            </label>
            <label>
              <span>Yurt dışına göre tutma ihtimali en az (%) · bunun üstü paylaşılır</span>
              <input name="minProb" type="number" inputMode="numeric" min={0} max={95} step={1} defaultValue={set.gap.minProb} required />
            </label>
            <label>
              <span>En az açık (%) · 0 = artıya geçen her açık</span>
              <input name="minGap" type="number" inputMode="decimal" min={0} max={50} step={0.1} defaultValue={set.gap.minGap} required />
            </label>
            <label>
              <span>En düşük oran</span>
              <input name="minOdd" type="number" inputMode="decimal" min={1.01} max={20} step={0.01} defaultValue={set.gap.minOdd.toFixed(2)} required />
            </label>
            <label>
              <span>İki paylaşım arası en az (dakika)</span>
              <input name="cooldownMin" type="number" inputMode="numeric" min={0} max={600} step={1} defaultValue={set.gap.cooldownMin} required />
            </label>
            <label>
              <span>Maça en çok kaç saat kala</span>
              <input name="hoursBefore" type="number" inputMode="numeric" min={1} max={48} step={1} defaultValue={set.gap.hoursBefore} required />
            </label>
            <label className="adm-check">
              <input name="results" type="checkbox" defaultChecked={set.gap.results !== false} />
              <span>Maç bitince sonucu (✅ kazandı / ❌ kaybetti) görsel ve metinle gönder</span>
            </label>
            <button className="btn primary block">💾 Oran açığı ayarlarını kaydet</button>
          </form>
          <div style={{ marginTop: 10 }}>
            <RescanButton />
          </div>
          <form action={sendGapResultsNow} style={{ marginTop: 10 }}>
            <button className="btn block">📨 Sonuçlanan oran açıklarını şimdi gönder</button>
          </form>
          <p className="muted small" style={{ marginBottom: 0 }}>
            Paylaşılanları ve sonuçlarını aşağıdaki <b>Kanal istatistiği → 🔍 Oran açığı</b> sekmesinde görebilir, karne görselini kanalda paylaşabilirsin.
          </p>
          {gapLast && (
            <p className="muted small" style={{ marginBottom: 0 }}>
              Son kontrol {new Date(gapLast.at).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}:{" "}
              {gapLast.r === 1 ? "1 açık paylaşıldı ✅" : gapLast.r === 0 ? "paylaşılacak açık yok" : String(gapLast.r)}
            </p>
          )}
        </section>
      )}

      <section className="card pad adm">
        <h2 className="card-title">Kanal istatistiği</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Kanalda paylaşılan tahminlerin kaçta kaçının tuttuğu ve tutanların oranları. (100 TL hesabı yalnız burada görünür, kanal görselinde yer almaz.) Dönemi seç, görseli
          kontrol et, sonra kanalda paylaş.
        </p>
        <div className="daytabs sk-tabs" role="tablist">
          {(["acik", "aciktum", "elle"] as StatsKind[]).map((k) => (
            <a key={k} href={`/admin?d=${scope}&t=${k}`} className={k === kind ? "on" : ""} role="tab" aria-selected={k === kind}>
              {k === "elle" ? "✍️" : k === "canli" ? "🔴" : k === "mac" ? "⚽" : k === "acik" ? "🔍" : "📋"} {KIND_LABEL[k]}
            </a>
          ))}
        </div>
        <div className="daytabs adm-tabs" role="tablist">
          {SCOPES.map((k) => (
            <a key={k} href={`/admin?d=${k}&t=${kind}`} className={k === scope ? "on" : ""} role="tab" aria-selected={k === scope}>
              {k === "tum" ? "Tümü" : SCOPE_LABEL[k]}
            </a>
          ))}
        </div>

        {st && p ? (
          <>
            <div className="adm-nums">
              <div>
                <span className="muted small">Paylaşılan</span>
                <b>{p.shared}</b>
              </div>
              <div>
                <span className="muted small">Tuttu</span>
                <b className="pos">
                  {p.hits}/{p.settled}
                </b>
              </div>
              <div>
                <span className="muted small">İsabet</span>
                <b>{p.settled ? `%${Math.round((p.hits / p.settled) * 100)}` : "—"}</b>
              </div>
              <div>
                <span className="muted small">Tutan ort. oran</span>
                <b>{st.avgWinOdd ? st.avgWinOdd.toFixed(2) : "—"}</b>
              </div>
              <div>
                <span className="muted small">100 TL ile</span>
                <b className={p.profit >= 0 ? "pos" : "neg"}>{p.counted ? `${p.profit >= 0 ? "+" : "−"}${Math.abs(Math.round(p.profit))} TL` : "—"}</b>
              </div>
            </div>
            {p.settled > 0 ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="adm-preview" src={`/api/admin/stats-image?d=${scope}&t=${kind}`} alt="Kanalda paylaşılacak istatistik görseli" />
                <form action={shareStats}>
                  <input type="hidden" name="scope" value={scope} />
                  <input type="hidden" name="kind" value={kind} />
                  <button className="btn primary block" disabled={!cfg}>
                    📤 {KIND_LABEL[kind]} · {SCOPE_LABEL[scope]} istatistiğini kanalda paylaş
                  </button>
                </form>
              </>
            ) : (
              <p className="muted small">
                Bu dönemde sonuçlanmış paylaşım yok{p.shared ? ` (${p.shared} tahmin sonuç bekliyor)` : ""}. Paylaşım kaydı bu özellikle başladı; daha önce
                kanala gidenler sayılmaz.
              </p>
            )}
            {st.rows.length > 0 && (
              <div className="adm-list">
                {st.rows.slice(0, 30).map((r) => (
                  <div key={r.id + r.at} className="learn-row">
                    <b className={r.won === true ? "pos" : r.won === false ? "neg" : "muted"}>{r.won === true ? "✓" : r.won === false ? "✗" : "…"}</b>
                    <span className="small">
                      {r.home} – {r.away} · {kind === "acik" || kind === "aciktum" ? `açık ${r.minute}` : kind === "elle" ? r.minute : kind === "mac" ? "maç önü" : `${r.minute} ${r.hg}-${r.ag}`}
                    </span>
                    <span className="small">
                      <b>{r.label}</b> @ {r.odd ? r.odd.toFixed(2) : "oransız"}
                      {r.fhg !== undefined ? ` · ${r.early ? "maç sürüyor" : "son"} ${r.fhg}-${r.fag}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="muted small">Veritabanı bağlı değil.</p>
        )}
      </section>
    </div>
  );
}
