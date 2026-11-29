"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { loadDrops } from "@/lib/drops";
import { loadIddaaOpen } from "@/lib/openOdds";
import { trDate } from "@/lib/tracking";
import { shareManual } from "@/lib/tgManual";

const pct = (x: number) => `%${(x * 100).toFixed(1).replace(".", ",")}`;
const go = (back: string, msg: string, id: string) => redirect(`${back}${back.includes("?") ? "&" : "?"}tg=${encodeURIComponent(msg)}#d-${encodeURIComponent(id)}`);

/** Admin: Pinnacle'da oranı düşen tercihi "ORAN DÜŞÜYOR" görseliyle kanalda paylaş */
export async function shareDropToChannel(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const key = String(formData.get("key") ?? "");
  const back = String(formData.get("back") ?? "/dusen-oranlar");
  const safe = back.startsWith("/dusen-oranlar") ? back : "/dusen-oranlar";
  if (!isAdmin(await currentUser())) redirect(safe);
  const r0 = (await loadDrops())?.rows.find((r) => r.id === id && r.key === key);
  if (!r0) go(safe, "Gönderilemedi: kayıt bulunamadı", id);
  const info = `Pinnacle oranı ${r0!.pinOpen.toFixed(2)} → ${r0!.pinNow.toFixed(2)} (↓${pct(r0!.drop)})`;
  const r = await shareManual((await loadAnalyses()).analyses, id, key, undefined, { title: "ORAN DÜŞÜYOR", info, src: "dusen" });
  go(safe, r.ok ? "ok" : `Gönderilemedi: ${r.error ?? "bilinmeyen hata"}`, id);
}

/** Admin: iddaa'da İY/MS 1/2 · 2/1 oranı düşen maçı kanalda paylaş */
export async function shareDonusDropToChannel(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const key = String(formData.get("key") ?? "");
  const back = "/donus/dusen";
  if (!isAdmin(await currentUser())) redirect(back);
  const { analyses } = await loadAnalyses();
  const a = analyses.find((x) => x.match.id === id);
  const open = a ? (await loadIddaaOpen(trDate(Date.parse(a.match.kickoff))))[id]?.l[key] : undefined;
  const now = a?.match.iddaa.find((l) => l.key === key)?.odd;
  const info = open && now && now < open ? `iddaa oranı ${open.toFixed(2)} → ${now.toFixed(2)} (↓${pct(1 - now / open)})` : undefined;
  const r = await shareManual(analyses, id, key, undefined, { title: "DÖNÜŞ ORANI DÜŞÜYOR", info, src: "donus-dusen" });
  go(back, r.ok ? "ok" : `Gönderilemedi: ${r.error ?? "bilinmeyen hata"}`, id);
}
