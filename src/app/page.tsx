import { redirect } from "next/navigation";

/** Ana sayfa: Oran açığı (Maçlar bölümü kaldırıldı) */
export default function Home() {
  redirect("/oran-acigi");
}
