"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { ensureKupons, shareKupon } from "@/lib/kupon";

const back = (msg: string) => redirect(`/kupon?tg=${encodeURIComponent(msg)}`);

/** Admin: kuponu kanalda paylaş */
export async function shareKuponToChannel(formData: FormData) {
  if (!isAdmin(await currentUser())) redirect("/kupon");
  const r = await shareKupon(String(formData.get("date") ?? ""), Number(formData.get("i") ?? 0));
  back(r.ok ? "ok" : `Gönderilemedi: ${r.error ?? "bilinmeyen hata"}`);
}

/** Admin: bugünün kuponlarını şimdi oluştur / yeniden oluştur (paylaşılmış kupon varsa değişmez) */
export async function rebuildKupons() {
  if (!isAdmin(await currentUser())) redirect("/kupon");
  const d = await ensureKupons((await loadAnalyses()).analyses, Date.now(), true);
  back(d?.kupons.length ? "yeni" : `Kupon oluşturulamadı: ${d?.note ?? "veri yok"}`);
}
