import { NextResponse, type NextRequest } from "next/server";
import { inBackground } from "@/lib/background";
import { handleUpdate } from "@/lib/asistan/bot";
import { webhookSecret } from "@/lib/asistan/memory";

export const dynamic = "force-dynamic";
// araç çağıran yapay zekâ turu ve veri okuma: Telegram'a hemen 200 dönülür, iş arka planda sürer
export const maxDuration = 300;

/** Telegram webhook: yalnız gizli başlık doğruysa kabul edilir */
export async function POST(req: NextRequest) {
  const secret = await webhookSecret();
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) return NextResponse.json({ ok: false }, { status: 401 });
  const u = await req.json().catch(() => null);
  if (u) inBackground(() => handleUpdate(u));
  return NextResponse.json({ ok: true });
}
