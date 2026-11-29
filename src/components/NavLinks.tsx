"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/oran-acigi", label: "Oran açığı", short: "Açık", icon: "🔍", match: (p: string) => p === "/" || p.startsWith("/oran-acigi") },
  { href: "/dusen-oranlar", label: "Düşen oranlar", short: "Düşen", icon: "📉", match: (p: string) => p.startsWith("/dusen-oranlar") },
  { href: "/oran-analizi", label: "Oran analizi", short: "Analiz", icon: "📊", match: (p: string) => p.startsWith("/oran-analizi") },
  { href: "/donus", label: "Dönüş", icon: "🔄", match: (p: string) => p.startsWith("/donus") },
  { href: "/kupon", label: "Kupon", icon: "🎟️", match: (p: string) => p.startsWith("/kupon") },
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
            {variant === "bottom" && "short" in it ? it.short : it.label}
          </Link>
        );
      })}
    </nav>
  );
}
