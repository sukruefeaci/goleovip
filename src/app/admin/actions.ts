"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { clearChannel, saveTelegramSettings, setTelegramEnabled, telegramSettings } from "@/lib/telegram";
import { postPrematchResults } from "@/lib/tgPre";
import { parseKind, postSharedResults, SCOPE_LABEL, shareStatsToChannel, type StatsScope } from "@/lib/tgStats";
import { postGapResults, recordAllGaps } from "@/lib/tgGap";
import { forceSyncOddsPapi } from "@/lib/providers/oddsPapi";
import { loadAnalyses } from "@/lib/data";
import { setupWebhook } from "@/lib/asistan/bot";
import { deleteAboneCode, duyuruGonder, newAboneCode, setAboneLimit, cancelAbone } from "@/lib/asistan/abone";
import { tgSend } from "@/lib/asistan/bot";
import { newLinkCode, unlinkChat, webhookSecret } from "@/lib/asistan/memory";
import { shareLiveManual, shareManual } from "@/lib/tgManual";
import { shareDonusNow } from "@/lib/tgDonus";

async function requireAdmin() {
  if (!isAdmin(await currentUser())) redirect("/admin");
}

const back = (msg: string, ok = true) => redirect(`/admin?${ok ? "ok" : "err"}=${encodeURIComponent(msg)}`);

export async function toggleTelegram(formData: FormData) {
  await requireAdmin();
  const on = formData.get("on") === "1";
  await setTelegramEnabled(on);
  back(on ? "Telegram paylaşımı açıldı." : "Telegram paylaşımı durduruldu. Canlı sekmesi açılsa bile kanala gönderilmeyecek.");
}

export async function shareStats(formData: FormData) {
  await requireAdmin();
  const scope = String(formData.get("scope")) as StatsScope;
  const kind = parseKind(formData.get("kind"));
  if (!(scope in SCOPE_LABEL)) back("Geçersiz dönem.", false);
  const r = await shareStatsToChannel(scope, kind);
  if (r.ok) back(`${SCOPE_LABEL[scope]} istatistik görseli kanalda paylaşıldı.`);
  else back(`Paylaşılamadı: ${r.error}`, false);
}

export async function saveSettings(formData: FormData) {
  await requireAdmin();
  const num = (k: string) => Number(String(formData.get(k) ?? "").replace(",", "."));
  const minProb = Math.round(num("minProb"));
  const minOdd = Math.round(num("minOdd") * 100) / 100;
  const cooldownMin = Math.round(num("cooldownMin"));
  if (!(minProb >= 50 && minProb <= 95)) back("Kazanma olasılığı eşiği %50 ile %95 arasında olmalı.", false);
  if (!(minOdd >= 1.01 && minOdd <= 10)) back("En düşük oran 1.01 ile 10 arasında olmalı.", false);
  if (!(cooldownMin >= 0 && cooldownMin <= 600)) back("Bekleme süresi 0 ile 600 dakika arasında olmalı.", false);
  const cur = await telegramSettings();
  await saveTelegramSettings({ ...cur, minProb, minOdd, cooldownMin, results: formData.get("results") === "on" });
  back(`Ayarlar kaydedildi: olasılık ≥ %${minProb}, oran ≥ ${minOdd.toFixed(2)}, bekleme ${cooldownMin} dk.`);
}

/** Canlı paylaşımların bekleyen sonuçları */
export async function sendResultsNow() {
  await requireAdmin();
  const n = await postSharedResults(Date.now(), 20_000, true);
  back(
    n ? `${n} canlı sonuç mesajı kanala gönderildi.` : "Gönderilecek canlı sonuç yok: son 24 saatte paylaşılan ve sonucu kesinleşmiş, henüz gönderilmemiş canlı tahmin bulunamadı.",
    n > 0,
  );
}

/** Maç önü paylaşımların bekleyen sonuçları */
export async function sendPreResultsNow() {
  await requireAdmin();
  const n = await postPrematchResults(Date.now(), true);
  back(
    n ? `${n} maç önü sonuç mesajı kanala gönderildi.` : "Gönderilecek maç önü sonucu yok: son 48 saatte paylaşılan, maçı bitmiş ve sonucu henüz gönderilmemiş tahmin bulunamadı.",
    n > 0,
  );
}

export async function saveGapSettings(formData: FormData) {
  await requireAdmin();
  const num = (k: string) => Number(String(formData.get(k) ?? "").replace(",", "."));
  const minGap = Math.round(num("minGap") * 10) / 10;
  const minProb = Math.round(num("minProb"));
  if (!(minProb >= 0 && minProb <= 95)) back("Tutma ihtimali eşiği %0 ile %95 arasında olmalı.", false);
  const minOdd = Math.round(num("minOdd") * 100) / 100;
  const cooldownMin = Math.round(num("cooldownMin"));
  const hoursBefore = Math.round(num("hoursBefore"));
  if (!(minGap >= 0 && minGap <= 50)) back("En az açık %0 ile %50 arasında olmalı.", false);
  if (!(minOdd >= 1.01 && minOdd <= 20)) back("En düşük oran 1.01 ile 20 arasında olmalı.", false);
  if (!(cooldownMin >= 0 && cooldownMin <= 600)) back("Bekleme süresi 0 ile 600 dakika arasında olmalı.", false);
  if (!(hoursBefore >= 1 && hoursBefore <= 48)) back("Maça kalan süre 1 ile 48 saat arasında olmalı.", false);
  const cur = await telegramSettings();
  const enabled = formData.get("enabled") === "on";
  await saveTelegramSettings({ ...cur, gap: { enabled, minGap, minProb, minOdd, cooldownMin, hoursBefore, results: formData.get("results") === "on" } });
  back(
    enabled
      ? `Oran açığı paylaşımı açık: açık ≥ %${minGap}, yurt dışına göre tutma > %${minProb}, oran ≥ ${minOdd.toFixed(2)}, maça ${hoursBefore} saat kala, bekleme ${cooldownMin} dk.`
      : "Oran açığı paylaşımı kapatıldı.",
  );
}

export async function savePreSettings(formData: FormData) {
  await requireAdmin();
  const num = (k: string) => Number(String(formData.get(k) ?? "").replace(",", "."));
  const minProb = Math.round(num("minProb"));
  const minOdd = Math.round(num("minOdd") * 100) / 100;
  const cooldownMin = Math.round(num("cooldownMin"));
  const hoursBefore = Math.round(num("hoursBefore"));
  if (!(minProb >= 50 && minProb <= 95)) back("Kazanma olasılığı eşiği %50 ile %95 arasında olmalı.", false);
  if (!(minOdd >= 1.01 && minOdd <= 10)) back("En düşük oran 1.01 ile 10 arasında olmalı.", false);
  if (!(cooldownMin >= 0 && cooldownMin <= 600)) back("Bekleme süresi 0 ile 600 dakika arasında olmalı.", false);
  if (!(hoursBefore >= 1 && hoursBefore <= 36)) back("Maça kalan süre 1 ile 36 saat arasında olmalı.", false);
  const cur = await telegramSettings();
  const enabled = formData.get("enabled") === "on";
  await saveTelegramSettings({ ...cur, pre: { enabled, minProb, minOdd, cooldownMin, hoursBefore, results: formData.get("results") === "on" } });
  back(
    enabled
      ? `Maç önü paylaşımı açık: olasılık ≥ %${minProb}, oran ≥ ${minOdd.toFixed(2)}, maça ${hoursBefore} saat kala, bekleme ${cooldownMin} dk.`
      : "Maç önü paylaşımı kapatıldı.",
  );
}

/** Sonuçlanan oran açığı paylaşımlarının kazandı / kaybetti mesajlarını hemen gönder (eski paylaşımlar dahil) */
export async function sendGapResultsNow() {
  await requireAdmin();
  const r = await postGapResults(Date.now(), true, 10);
  if (typeof r === "number") back(r ? `${r} oran açığı sonucu kanala gönderildi.` : "Gönderilecek sonuçlanmış oran açığı paylaşımı yok (sonuçlar maç bitiminden ~2 saat sonra işlenir).");
  else back(`Gönderilemedi: ${r}`, false);
}

/** Kanal paylaşımları: canlı / maç önü / oran açığı tek tek aç-kapat */
export async function toggleChannel(formData: FormData) {
  await requireAdmin();
  const kind = String(formData.get("kind"));
  const on = formData.get("on") === "1";
  const cur = await telegramSettings();
  const label = kind === "canli" ? "Canlı tahmin" : kind === "mac" ? "Maç önü tahmin" : "Oran açığı";
  if (kind === "canli") await saveTelegramSettings({ ...cur, liveEnabled: on });
  else if (kind === "mac") await saveTelegramSettings({ ...cur, pre: { ...cur.pre, enabled: on } });
  else if (kind === "acik") await saveTelegramSettings({ ...cur, gap: { ...cur.gap, enabled: on } });
  else back("Geçersiz seçim.", false);
  if (on) await setTelegramEnabled(true);
  back(`${label} paylaşımı ${on ? "açıldı" : "kapatıldı"}.`);
}

/** Kanaldaki gönderileri sil (onay kutusu işaretli olmalı) */
export async function clearChannelNow(formData: FormData) {
  await requireAdmin();
  if (formData.get("confirm") !== "on") back("Silmek için önce onay kutusunu işaretle.", false);
  const r = await clearChannel();
  if (!r.ok) back(`Kanal temizlenemedi: ${r.error}`, false);
  back(
    `Kanal temizlendi (son ${r.tried} mesaj numarası tarandı). Telegram kuralı gereği bot yalnız son 48 saatteki mesajları silebilir; daha eski olanlar kanalda kalmış olabilir.`,
  );
}

/** Yurt dışı oranları (OddsPapi) tüm liglerde hemen yeniden çek, açıkları yeniden hesapla */
export async function rescanGapsNow() {
  await requireAdmin();
  const { analyses } = await loadAnalyses();
  const r = (await forceSyncOddsPapi(analyses).catch((e) => ({ note: (e as Error).message }))) as Record<string, unknown>;
  const added = await recordAllGaps(analyses).catch(() => 0);
  if (r.note) back(`Tarama yapılamadı: ${r.note}`, false);
  back(`Yeniden tarandı: ${r.requests ?? 0} istek, ${r.leagues ?? 0} lig, ${r.withOdds ?? 0} maçın yurt dışı oranı hazır, ${added} yeni artı açık bulundu. Oran açığı sayfasına bakabilirsin.`);
}

/** Elle paylaşım: seçilen maç ve tercihi görselli kanala gönder */
export async function shareManualNow(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const live = Number(formData.get("live") ?? 0);
  const key = String(formData.get("key") ?? "");
  const note = String(formData.get("note") ?? "").slice(0, 220);
  if ((!id && !live) || !key) back("Önce bir tercih seç.", false);
  const r = live ? await shareLiveManual(live, key, note) : await shareManual((await loadAnalyses()).analyses, id, key, note);
  if (r.ok) back("Tercih kanalda paylaşıldı. Maç bitince sonucu otomatik gidecek.");
  else back(`Paylaşılamadı: ${r.error}`, false);
}

/** Dönüş Bekliyoruz görselini kanalda paylaş */
export async function shareDonusAdmin() {
  await requireAdmin();
  const r = await shareDonusNow((await loadAnalyses()).analyses);
  if (r.ok) back(`Dönüş Bekliyoruz görseli kanalda paylaşıldı (${r.n} maç).`);
  else back(`Paylaşılamadı: ${r.error ?? "bilinmeyen hata"}`, false);
}

/** Kişisel asistan: Telegram webhook'unu kur ve bağlama kodu üret */
export async function setupAsistan() {
  await requireAdmin();
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  const secret = await webhookSecret(true);
  const r = await setupWebhook(`${proto}://${host}`, secret!);
  if (!r.ok) back(`Asistan kurulamadı: ${r.error}`, false);
  const code = await newLinkCode();
  redirect(`/admin?asistan=${encodeURIComponent(`${code}|${r.bot ?? ""}`)}#asistan`);
}

/** Kişisel asistan bağlantısını kaldır */
export async function unlinkAsistan() {
  await requireAdmin();
  await unlinkChat();
  back("Asistan bağlantısı kaldırıldı.");
}

/** Abone: süreli kod üret */
export async function createAboneCode(formData: FormData) {
  await requireAdmin();
  const days = Number(formData.get("custom") || formData.get("days"));
  if (!(days >= 1 && days <= 365)) back("Süre 1 ile 365 gün arasında olmalı.", false);
  const note = String(formData.get("note") ?? "").trim() || undefined;
  const limit = Number(formData.get("limit") || 2);
  if (!(limit >= 1 && limit <= 100)) back("Günlük kupon hakkı 1 ile 100 arasında olmalı.", false);
  const k = await newAboneCode(days, note, limit);
  redirect(`/admin?abonekod=${encodeURIComponent(`${k.code}|${k.days}|${k.limit}`)}#aboneler`);
}

/** Abone: kullanılmamış kodu sil */
export async function removeAboneCode(formData: FormData) {
  await requireAdmin();
  await deleteAboneCode(String(formData.get("code") ?? ""));
  redirect("/admin#aboneler");
}

/** Abone: tüm aktif kullanıcılara duyuru */
export async function sendDuyuru(formData: FormData) {
  await requireAdmin();
  const text = String(formData.get("text") ?? "").trim();
  if (!text) back("Duyuru metni boş.", false);
  const n = await duyuruGonder(text.slice(0, 3500), (c, t) => tgSend(c, t));
  back(n ? `Duyuru ${n} aktif kullanıcıya gönderildi.` : "Aktif kullanıcı yok, duyuru gönderilmedi.", n > 0);
}

/** Abone: günlük kupon hakkını değiştir */
export async function changeAboneLimit(formData: FormData) {
  await requireAdmin();
  const limit = Number(formData.get("limit"));
  if (!(limit >= 1 && limit <= 100)) back("Günlük kupon hakkı 1 ile 100 arasında olmalı.", false);
  await setAboneLimit(String(formData.get("chat") ?? ""), limit);
  redirect("/admin#aboneler");
}

/** Abone: üyeliği iptal et */
export async function cancelAboneAction(formData: FormData) {
  await requireAdmin();
  await cancelAbone(String(formData.get("chat") ?? ""), (c, t) => tgSend(c, t));
  redirect("/admin#aboneler");
}
