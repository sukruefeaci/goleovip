/**
 * Gemini + Google Arama: internetten güncel bilgi (ör. biten maçın skoru).
 * Ayrı bir istek olarak çalışır (arama aracı, asistanın kendi araçlarıyla aynı istekte kullanılamayabiliyor).
 */
export async function webAra(soru: string): Promise<{ cevap: string; kaynaklar: string[] } | { hata: string }> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return { hata: "GEMINI_API_KEY yok" };
  const models = [...new Set([process.env.GEMINI_MODEL?.trim(), "gemini-3.5-flash-lite"].filter(Boolean) as string[])];
  let last = "";
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: soru }] }],
          tools: [{ google_search: {} }],
          generationConfig: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const j = (await res.json().catch(() => null)) as {
        candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { title?: string; uri?: string } }[] } }[];
        error?: { message?: string };
      } | null;
      const c = j?.candidates?.[0];
      const text = (c?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
      if (res.ok && text) {
        const kaynaklar = [...new Set((c?.groundingMetadata?.groundingChunks ?? []).map((g) => g.web?.title).filter(Boolean) as string[])].slice(0, 3);
        return { cevap: text, kaynaklar };
      }
      last = j?.error?.message ?? `Gemini ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  return { hata: last || "internette sonuç bulunamadı" };
}
