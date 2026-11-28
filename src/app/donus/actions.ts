"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { shareDonusNow } from "@/lib/tgDonus";

/** Admin: bugünün dönüş tahminlerini "DÖNÜŞ BEKLİYORUZ" görseliyle kanalda paylaş */
export async function shareDonusToChannel() {
  if (!isAdmin(await currentUser())) redirect("/donus");
  const r = await shareDonusNow((await loadAnalyses()).analyses);
  redirect(`/donus?tg=${encodeURIComponent(r.ok ? `ok:${r.n}` : `Gönderilemedi: ${r.error ?? "bilinmeyen hata"}`)}`);
}
