"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Maçlar", icon: "⚽", match: (p: string) => p === "/" || p.startsWith("/mac/") },
  { href: "/secki", label: "Seçki", icon: "⭐", match: (p: string) => p.startsWith("/secki") },
  { href: "/uclu", label: "Üçlü", icon: "🤝", match: (p: string) => p.startsWith("/uclu") },
  { href: "/canli", label: "Canlı", icon: "🔴", match: (p: string) => p.startsWith("/canli") },
  { href: "/kupon", label: "Kupon", icon: "🎟️", match: (p: string) => p.startsWith("/kupon") },
  { href: "/donus", label: "Dönüş", icon: "🔄", match: (p: string) => p.startsWith("/donus") },
  { href: "/oran-analizi", label: "Oranlar", icon: "📊", match: (p: string) => p.startsWith("/oran-analizi") || p.startsWith("/oran-acigi") || p.startsWith("/dusen-oranlar") },
  { href: "/ai", label: "AI", icon: "🧠", match: (p: string) => p.startsWith("/ai"), topOnly: true },
  { href: "/nasil-calisir", label: "Bilgi", icon: "📘", match: (p: string) => p.startsWith("/nasil-calisir"), topOnly: true },
];

export default function NavLinks({ variant }: { variant: "top" | "bottom" }) {
  const path = usePathname() ?? "/";
  return (
    <nav className={variant === "top" ? "topnav" : "bottomnav"} aria-label={variant === "top" ? "Ana menü" : "Alt menü"}>
      {ITEMS.filter((it) => variant === "top" || !("topOnly" in it)).map((it) => {
        const active = it.match(path);
        return (
          <Link key={it.href} href={it.href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
            {variant === "bottom" && <span aria-hidden>{it.icon}</span>}
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
