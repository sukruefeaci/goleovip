"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { shareGapNow } from "@/lib/tgGap";

/** Admin: oran açığı sayfasındaki tercihi kanalda paylaş; sonucu maç bitince otomatik gönderilir */
export async function shareGapToChannel(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const key = String(formData.get("key") ?? "");
  const back = String(formData.get("back") ?? "/oran-acigi");
  const safeBack = back.startsWith("/oran-acigi") ? back : "/oran-acigi";
  if (!isAdmin(await currentUser())) redirect(safeBack);
  const r = await shareGapNow((await loadAnalyses()).analyses, id, key);
  const sep = safeBack.includes("?") ? "&" : "?";
  redirect(`${safeBack}${sep}tg=${encodeURIComponent(r.ok ? "ok" : `Gönderilemedi: ${r.error ?? "bilinmeyen hata"}`)}#m-${encodeURIComponent(id)}`);
}
