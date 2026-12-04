"use server";

import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { forceSyncOddsPapi } from "@/lib/providers/oddsPapi";

/** Seçilen maçın Pinnacle oranlarını şimdi yeniden çek (birkaç istek harcar) */
export async function refreshPinnacle(formData: FormData) {
  if (!isAdmin(await currentUser())) redirect("/pinnacle");
  const id = String(formData.get("id") ?? "");
  const q = String(formData.get("q") ?? "");
  const m = (await loadAnalyses()).analyses.find((a) => a.match.id === id);
  let note = "Maç bulunamadı";
  if (m) {
    const r = (await forceSyncOddsPapi([m], Date.now(), Date.now() + 45_000).catch((e) => ({ note: (e as Error).message }))) as { note?: string; fetched?: number; matched?: number };
    note = r?.note ? `Güncellenemedi: ${r.note}` : r?.matched === 0 ? "Pinnacle'da bu maç eşleşmedi" : "Pinnacle oranları güncellendi";
  }
  redirect(`/pinnacle?q=${encodeURIComponent(q)}&id=${encodeURIComponent(id)}&n=${encodeURIComponent(note)}&t=${Date.now()}`);
}
