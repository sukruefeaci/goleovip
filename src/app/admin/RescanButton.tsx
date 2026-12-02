"use client";

import { useState } from "react";
import type { RescanResult } from "@/app/api/admin/rescan/route";

/** Oran açıklarını yeniden tara: tarama sürerken yükleme ekranı, bitince sonuç penceresi */
export default function RescanButton() {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [res, setRes] = useState<RescanResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async () => {
    setState("busy");
    setErr(null);
    setRes(null);
    try {
      const r = await fetch("/api/admin/rescan", { method: "POST" });
      const j = (await r.json().catch(() => null)) as RescanResult | null;
      if (!r.ok || !j) throw new Error(j?.error ?? `Sunucu hatası (${r.status})`);
      setRes(j);
      if (!j.ok) setErr(j.error ?? "Tarama tamamlanamadı");
    } catch (e) {
      setErr((e as Error).message === "Failed to fetch" ? "Bağlantı koptu ya da süre doldu" : (e as Error).message);
    }
    setState("done");
  };

  return (
    <>
      <button type="button" className="btn primary block" onClick={run} disabled={state === "busy"}>
        🔄 Oran açıklarını şimdi yeniden tara
      </button>
      {state !== "idle" && (
        <div className="rs-over" role="dialog" aria-modal="true" aria-label="Oran açığı taraması">
          <div className="rs-box">
            {state === "busy" ? (
              <>
                <div className="rs-spin" aria-hidden />
                <b className="rs-title">Taranıyor…</b>
                <p className="muted small">Yurt dışı oranlar tüm liglerde yeniden çekiliyor ve açıklar hesaplanıyor. Bu 1–3 dakika sürebilir, sayfayı kapatma.</p>
              </>
            ) : (
              <>
                <button type="button" className="rs-x" onClick={() => setState("idle")} aria-label="Kapat">
                  ✕
                </button>
                <b className="rs-title">{err ? "⚠ Tarama tamamlanamadı" : "✓ Tarama bitti"}</b>
                {err && <p className="rs-err small">{err}</p>}
                {res && (
                  <div className="rs-nums">
                    <div>
                      <b>{res.scanned}</b>
                      <span>lig tarandı</span>
                    </div>
                    <div>
                      <b>{res.matches}</b>
                      <span>maç bulundu</span>
                    </div>
                    <div>
                      <b className={res.gaps ? "pos" : ""}>{res.gaps}</b>
                      <span>açık bulundu</span>
                    </div>
                  </div>
                )}
                {res && (
                  <p className="muted small" style={{ margin: 0 }}>
                    {res.gapMatches ? `${res.gapMatches} maçta açık var` : "Şu an artı açık yok"}
                    {res.added ? ` · ${res.added} yeni açık kaydedildi` : ""} · {res.requests} istek · {res.seconds} sn
                    {res.waiting ? ` · ${res.waiting} lig bir sonraki taramaya kaldı` : ""}
                  </p>
                )}
                {res && res.gaps > 0 && (
                  <a href="/oran-acigi" className="btn primary block" style={{ marginTop: 12 }}>
                    Oran açığı sayfasına git
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
