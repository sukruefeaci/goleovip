import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/current";
import { isAdmin } from "@/lib/admin";
import { loadAnalyses } from "@/lib/data";
import { foreignOddsLookup } from "@/lib/foreignOdds";
import { scanGaps } from "@/lib/oddsGap";
import { forceSyncOddsPapi } from "@/lib/providers/oddsPapi";
import { recordAllGaps } from "@/lib/tgGap";

export const dynamic = "force-dynamic";
// Zorla tarama 30'a kadar OddsPapi isteği yapar (1 sn hız sınırı): sayfa işlemlerinin 120 sn sınırına sığmaz
export const maxDuration = 300;

export interface RescanResult {
  ok: boolean;
  error?: string;
  /** isteği yapılan (yenilenen) lig sayısı / sitedeki maçların bulunduğu lig sayısı */
  scanned: number;
  leagues: number;
  /** yurt dışı oranı olan yaklaşan maç sayısı */
  matches: number;
  /** şu an artı olan açık sayısı ve açık olan maç sayısı */
  gaps: number;
  gapMatches: number;
  added: number;
  requests: number;
  waiting: number;
  seconds: number;
}

/** Admin: yurt dışı oranları tüm liglerde yeniden çek, açıkları yeniden hesapla */
export async function POST() {
  if (!isAdmin(await currentUser())) return NextResponse.json({ ok: false, error: "Yetki yok" }, { status: 403 });
  const t0 = Date.now();
  const deadline = t0 + 200_000; // kayıt ve hesap için pay bırak
  const { analyses } = await loadAnalyses();
  const r = (await forceSyncOddsPapi(analyses, t0, deadline).catch((e) => ({ note: (e as Error).message }))) as Record<string, unknown>;
  const now = Date.now();
  const added = await recordAllGaps(analyses, now, { open: false }).catch(() => 0);
  const afFor = await foreignOddsLookup(now);
  const upcoming = analyses.filter((a) => Date.parse(a.match.kickoff) > now);
  const matches = upcoming.filter((a) => afFor(a)).length;
  const found = scanGaps(analyses, 0, now, afFor);
  const res: RescanResult = {
    ok: !r.note,
    error: r.note ? String(r.note) : undefined,
    scanned: Number(r.scanned ?? 0),
    leagues: Number(r.leagues ?? 0),
    matches,
    gaps: found.reduce((n, g) => n + g.rows.length, 0),
    gapMatches: found.length,
    added: Number(added) || 0,
    requests: Number(r.requests ?? 0),
    waiting: Number(r.waiting ?? 0),
    seconds: Math.round((Date.now() - t0) / 1000),
  };
  return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
}
