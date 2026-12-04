import { setJSON } from "../auth/store";
import { aboneCizgi, aboneAcik, aboneKarne, aboneKupon, fmtDate, isActive, limitOf, loadAbone, redeem, touch } from "./abone";
import { firstSeen, linkedChat, loadHistory, saveHistory, setLinkedChat, useLinkCode, type Turn } from "./memory";
import { notesText, resetCtx, runTool, TOOL_DECLS } from "./tools";

/**
 * Kişisel Telegram asistanı: yalnız bağlı admin sohbetine cevap verir.
 * Model: Google Gemini (GEMINI_API_KEY; ücretsiz katman yeterli). Araç çağırma (function calling) ile sitenin verisini kullanır.
 */
// Google eski modelleri kapatabiliyor: hata mesajında önerilen modele bir kez geçilir (çalışma boyunca hatırlanır)
let modelOverride: string | null = null;
const MODEL = () => modelOverride || process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
export const geminiKey = () => process.env.GEMINI_API_KEY?.trim() || null;
const TG = (m: string) => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN?.trim()}/${m}`;

export async function tgSend(chat: string | number, text: string, markup?: unknown) {
  for (let i = 0; i < text.length; i += 3900)
    await fetch(TG("sendMessage"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: text.slice(i, i + 3900), disable_web_page_preview: true, ...(markup && i + 3900 >= text.length ? { reply_markup: markup } : {}) }) }).catch(() => {});
}

/* ------------------------------------------------------------ aboneler (butonlu menü, yapay zekâ yok) */
const B = { kupon: "🎟 Kupon al", acik: "📊 Açık oranlar", cizgi: "📏 Çizgi açıkları", karne: "📈 Karnem" };
const MENU = { keyboard: [[{ text: B.kupon }, { text: B.acik }], [{ text: B.cizgi }, { text: B.karne }]], resize_keyboard: true, is_persistent: true };
const NOMENU = { remove_keyboard: true };

async function aboneUpdate(chatId: number, text: string, chat: { first_name?: string; username?: string }) {
  const id = String(chatId);
  const users = await loadAbone();
  const u = users[id];
  const code = text.match(/^(?:\/start\s+|\/bagla\s+)?(GV-[A-Z0-9]{6})$/i)?.[1];
  if (code) {
    const r = await redeem(code, id, chat.first_name, chat.username);
    if (r.ok) Object.assign(users, await loadAbone());
    if (!r.ok) return tgSend(chatId, `⚠️ ${r.error}`, isActive(u) ? MENU : undefined);
    return tgSend(chatId, `✅ Üyeliğin açıldı.\n⏰ Bitiş: ${fmtDate(r.end)}\n\nAşağıdaki butonları kullan:\n${B.kupon}: günde ${limitOf(users[id])} kupon\n${B.acik}: iddaa'nın yurt dışından yüksek verdiği oranlar\n${B.cizgi}: iddaa'nın çizgiyi yurt dışından farklı açtığı maçlar\n${B.karne}: kuponlarının sonuçları`, MENU);
  }
  if (!u) return tgSend(chatId, "Bu bot üyelere özeldir. Üyelik kodun varsa buraya yaz (ör. GV-ABC123).");
  if (!isActive(u)) return tgSend(chatId, u.cancelled ? "⛔ Üyeliğin iptal edildi. Yeni üyelik için yöneticiden kod al ve buraya yaz." : "⏰ Üyelik süren doldu. Devam etmek için yöneticiden yeni kod al ve buraya yaz.", NOMENU);
  void touch(id, chat.first_name, chat.username);
  if (text === B.kupon || text === "/kupon") {
    void typing(chatId);
    return tgSend(chatId, await aboneKupon(id), MENU);
  }
  if (text === B.acik || text === "/acik") {
    void typing(chatId);
    return tgSend(chatId, await aboneAcik(), MENU);
  }
  if (text === B.cizgi || text === "/cizgi") return tgSend(chatId, await aboneCizgi(), MENU);
  if (text === B.karne || text === "/karne") return tgSend(chatId, await aboneKarne(id, u), MENU);
  return tgSend(chatId, `Aşağıdaki butonları kullan.\n⏰ Üyelik bitişi: ${fmtDate(u.end)}`, MENU);
}
const typing = (chat: string | number) => fetch(TG("sendChatAction"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, action: "typing" }) }).catch(() => {});

function system(notes: string): string {
  const now = new Date().toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "full", timeStyle: "short" });
  return `Sen goleo VIP'in kişisel asistanısın; tek kullanıcın sitenin sahibi (admin). Türkçe, kısa ve net cevap ver. Şu an: ${now} (Türkiye saati).
Görevlerin:
1) Kupon yapmak: her zaman kupon_yap aracını kullan; oranı ya da maçı asla uydurma. Kullanıcı ayrıntı vermezse varsayılan: bugün, 1 kupon, 2 maç, toplam oran 1.90–2.20. Kuponu şöyle yaz: her maç için saat · maç · tercih @ oran, sonra toplam oran. Tercih türü kısaltmaları: ms (maç sonucu), cs (çifte şans), kg (karşılıklı gol), ust/alt (gol), iy (ilk yarı), takim (takım golleri), korner, kart.
2) Kanalda paylaşmak: kullanıcı "şu maçı şu tercihten paylaş" derse önce mac_ara ile maçı bul, sonra secenekler ile doğru anahtarı seç ve kanalda_paylas'ı çağır. Birden fazla maç ya da tercih uyuyorsa paylaşmadan önce hangisi olduğunu sor. Paylaşımdan sonra sonucu bildir.
3) Öğrenmek: kullanıcı kalıcı bir tercih ya da kural söylerse ("kart koyma", "akşam maçlarını seviyorum") hafizaya_yaz ile kaydet ve kuponlarda uygula (dışlamaları kupon_yap'ın haric/sadece alanlarıyla). Karne sorulursa karne aracını kullan; öğrenme katsayılarını sade dille anlat.
4) Oran açıkları sorulursa oran_aciklari aracını kullan.
5) Skor tahmini istenirse mac_ara ile maçı bul, skor_tahmini aracını kullan; en olası skoru ve ihtimalini söyle, kesin değil diye belirt.
6) Biten maçların skoru sorulursa mac_sonucu aracını kullan (internetten arar). Sonucu kısa yaz; sonuç SportScore'dan geldiyse cevabın sonuna "Powered by SportScore" yaz. Gereksiz araç çağırma; bir araç sonuç vermezse kullanıcıya bunu söyle.
Kazanç garantisi verme; ihtimalleri olduğu gibi söyle. Tahmin isteklerinde yalnız araçların verdiği veriye dayan.
Kullanıcının kalıcı notları (hafıza):
${notes}`;
}

type Part = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: unknown; thoughtSignature?: string };
type Content = { role: "user" | "model"; parts: Part[] };

async function gemini(contents: Content[], sys: string, retried = false): Promise<Content> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey()! },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, tools: [{ functionDeclarations: TOOL_DECLS }], generationConfig: { temperature: 0.3 } }),
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await res.json().catch(() => null)) as { candidates?: { content?: Content }[]; error?: { message?: string } } | null;
  if (!res.ok || !j?.candidates?.[0]?.content) {
    const msg = j?.error?.message ?? `Gemini ${res.status}`;
    const sug = msg.match(/use (?:models\/)?(gemini-[a-z0-9.\-]+)/i)?.[1];
    if (!retried && sug && sug !== MODEL()) {
      modelOverride = sug;
      return gemini(contents, sys, true);
    }
    throw new Error(msg);
  }
  return j.candidates[0].content;
}

/** Bir kullanıcı mesajını cevapla (araç döngüsü en çok 6 tur) */
export async function answer(chat: string, text: string): Promise<string> {
  resetCtx();
  const hist = await loadHistory(chat);
  const contents: Content[] = [...hist.map((h) => ({ role: h.role, parts: [{ text: h.text }] })), { role: "user", parts: [{ text }] }];
  const sys = system(await notesText());
  let final = "";
  for (let turn = 0; turn < 6; turn++) {
    const c = await gemini(contents, sys);
    contents.push({ role: "model", parts: c.parts ?? [] });
    const calls = (c.parts ?? []).filter((p) => p.functionCall);
    if (!calls.length) {
      final = (c.parts ?? []).map((p) => p.text ?? "").join("").trim();
      break;
    }
    const responses: Part[] = [];
    for (const p of calls) {
      const fc = p.functionCall!;
      let out: unknown;
      try {
        out = await runTool(fc.name, fc.args ?? {}, text);
      } catch (e) {
        out = { hata: (e as Error).message };
      }
      responses.push({ functionResponse: { name: fc.name, response: { sonuc: out } } });
    }
    contents.push({ role: "user", parts: responses });
  }
  final ||= "Bu isteği tamamlayamadım, biraz farklı söyler misin?";
  const h: Turn[] = [...hist, { role: "user", text }, { role: "model", text: final }];
  await saveHistory(chat, h);
  return final;
}

const KOMUT: Record<string, string> = {
  "/kupon": "Bugün için 2 maçlık, toplam oranı 1.90–2.20 arası 1 kupon yap.",
  "/karne": "Kuponlarının karnesini ve öğrendiklerini göster.",
  "/acik": "Şu anki oran açıklarını göster.",
  "/hafiza": "Hafızadaki notlarımı listele.",
};

/** Telegram güncellemesi */
export async function handleUpdate(u: { update_id?: number; message?: { chat?: { id?: number; first_name?: string; username?: string }; text?: string } }) {
  if (u.update_id !== undefined && !(await firstSeen(u.update_id))) return;
  const chatId = u.message?.chat?.id,
    text = u.message?.text?.trim();
  if (!chatId || !text) return;
  const linked = await linkedChat();
  const bag = text.match(/^\/bagla\s+(\d{6})$/);
  if (bag) {
    if (await useLinkCode(bag[1])) {
      await setLinkedChat(String(chatId), u.message?.chat?.username ?? u.message?.chat?.first_name);
      await tgSend(chatId, "✅ Bağlandı. Artık kişisel asistanınım.\n\nÖrnekler:\n• Bana bugün 2.00'lık kupon yap\n• Akşam 19:00'dan sonraki maçlardan 3'lü yap, kart olmasın\n• Beşiktaş Galatasaray karşılıklı gol var paylaş\n• /kupon · /karne · /acik · /hafiza");
    } else await tgSend(chatId, "Kod geçersiz ya da süresi dolmuş. Admin panelinden yeni kod al.");
    return;
  }
  if (!linked || linked.id !== String(chatId)) {
    await aboneUpdate(chatId, text, u.message?.chat ?? {});
    return;
  }
  if (!geminiKey()) {
    await tgSend(chatId, "Yapay zekâ anahtarı (GEMINI_API_KEY) henüz Vercel'e eklenmedi.");
    return;
  }
  const q = KOMUT[text.split(/\s|@/)[0]] ?? text;
  void typing(chatId);
  const tick = setInterval(() => void typing(chatId), 4500);
  try {
    // sessiz kalmasın: 100 sn'de bitmezse haber ver (Vercel işlemi daha sonra kesebilir)
    const reply = await Promise.race([answer(String(chatId), q), new Promise<string>((_, rej) => setTimeout(() => rej(new Error("zaman aşımı (100 sn). Soruyu biraz daha kısa/net sorar mısın?")), 100_000))]);
    await tgSend(chatId, reply);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await setJSON("asistan:son_hata", { at: new Date().toISOString(), soru: text.slice(0, 200), hata: msg }).catch(() => {});
    await tgSend(chatId, `⚠️ Bir hata oldu: ${msg}`);
  } finally {
    clearInterval(tick);
  }
}

/** Admin: webhook'u kur ve bot adını döndür */
export async function setupWebhook(origin: string, secret: string): Promise<{ ok: boolean; bot?: string; error?: string }> {
  const me = (await fetch(TG("getMe")).then((r) => r.json()).catch(() => null)) as { result?: { username?: string } } | null;
  const r = (await fetch(TG("setWebhook"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: `${origin}/api/telegram/asistan`, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true }),
  }).then((x) => x.json()).catch((e) => ({ ok: false, description: (e as Error).message }))) as { ok?: boolean; description?: string };
  return r.ok ? { ok: true, bot: me?.result?.username } : { ok: false, error: r.description ?? "setWebhook başarısız" };
}

/** Botun kullanıcı adı (davet bağlantısı için) */
export async function botUsername(): Promise<string | null> {
  const me = (await fetch(TG("getMe"), { next: { revalidate: 3600 } }).then((r) => r.json()).catch(() => null)) as { result?: { username?: string } } | null;
  return me?.result?.username ?? null;
}
