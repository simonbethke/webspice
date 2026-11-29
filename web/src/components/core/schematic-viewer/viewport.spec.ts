/**
 * Unit-Tests der Viewport-Mathematik (Task 17) + `pinchStep` (Task 21).
 *
 * Modell: `screen = S * (k * x + t)` (S = CTM-Skala, k = Zoom, t =
 * Translation in viewBox-Einheiten). Daraus folgen die drei
 * Invarianten, die hier abgesichert werden (docs „Required test
 * cases" → Aufgabe 17):
 *   1. Pann: `Δt = Δclient / S` — 1:1 mit der Maus, unabhängig von `k`.
 *   2. Wheel-Zoom-Anker: `(r − t)/k` ist invariant.
 *   3. 1:1/Fit: Content-Mittelpunkt landet im viewBox-Mittelpunkt;
 *      Fit-Faktor = `min(vb.w/cw, vb.h/ch)`.
 */

import {
  MAX_K,
  MIN_K,
  centerContent,
  clampK,
  fitZoom,
  panDelta,
  pinchStep,
  zoomTarget,
} from './viewport';

describe('viewport-Mathematik (Task 17)', () => {
  it('MIN_K/MAX_K bleiben 0.1 … 50', () => {
    expect(MIN_K).toBe(0.1);
    expect(MAX_K).toBe(50);
  });

  it('clampK klemmt auf [MIN_K, MAX_K] und normalisiert nicht-finite Werte', () => {
    expect(clampK(0.05)).toBe(MIN_K);
    expect(clampK(0.1)).toBe(MIN_K);
    expect(clampK(50)).toBe(MAX_K);
    expect(clampK(1000)).toBe(MAX_K);
    expect(clampK(2.5)).toBe(2.5);
    expect(clampK(NaN)).toBe(1);
    expect(clampK(Infinity)).toBe(1);
  });

  it('panDelta: Δt = Δclient/S — unabhängig vom Zoom-Faktor (1:1)', () => {
    /**
     * Pann-Regression (Task 17): 100 px Mausegang bei CTM-Skala 2
     * ⇒ Δt = 50 viewBox-Einheiten ⇒ Screen-Wege S·Δt = 100 px,
     * bei JEDEM k (k=0.5 und k=2).
     * Der alte Bug teilte zusätzlich durch k (Δt = Δclient/(S·k)) —
     * hier abgesichert: panDelta kennt kein `k`.
     */
    expect(panDelta(100, 100, 2)).toEqual({ x: 50, y: 50 });
    /** Skala 1 (1 px = 1 Einheit): 1:1 direkt. */
    expect(panDelta(100, -50, 1)).toEqual({ x: 100, y: -50 });
    /** Skala 0.5 (Herauszoomt-Bild, z. B. 100 viewBox-Einheiten auf 50 px). */
    expect(panDelta(100, 100, 0.5)).toEqual({ x: 200, y: 200 });
    /** Degenerat: Skala 0 (keine CTM) → kein Divide-by-zero, S=1. */
    expect(panDelta(10, -10, 0)).toEqual({ x: 10, y: -10 });
  });

  it('zoomTarget: Anker-Invariante (r−t)/k über Zoom-Schritte', () => {
    const t0 = { x: 3, y: -4 };
    const r = { x: 50, y: 20 };

    /** Zoom hinein k0=1 → k1=2. */
    const t1 = zoomTarget(t0, 1, 2, r);
    /** Invariante: (r−t)/k bleibt konstant (Anker `r` fix). */
    expect((r.x - t1.x) / 2).toBeCloseTo((r.x - t0.x) / 1);
    expect((r.y - t1.y) / 2).toBeCloseTo((r.y - t0.y) / 1);
    /** Explizit: t' = r − (k1/k0)·(r − t0). */
    expect(t1.x).toBe(r.x - 2 * (r.x - t0.x));
    expect(t1.y).toBe(r.y - 2 * (r.y - t0.y));

    /** Zoom heraus k=2 → k=0.5 (nicht-1-k0-Regression, Task 17). */
    const t2 = zoomTarget(t1, 2, 0.5, r);
    expect((r.x - t2.x) / 0.5).toBeCloseTo((r.x - t0.x) / 1);
    expect((r.y - t2.y) / 0.5).toBeCloseTo((r.y - t0.y) / 1);
    /** Zwei Schritte additiv: k1/k0=2 dann k2/k1=0.25 ⇒ netto 0.5. */
    expect(t2.x).toBeCloseTo(r.x - 0.5 * (r.x - t0.x));
  });

  it('centerContent: Content-Mittelpunkt → viewBox-Mittelpunkt', () => {
    const vbCx = 100;
    const vbCy = 80;
    const ccx = 60;
    const ccy = 40;
    const t = centerContent(vbCx, vbCy, 2, ccx, ccy);
    /** k·cc + t = vbCenter (bei k=1 und k=3 beide). */
    expect(2 * ccx + t.x).toBe(vbCx);
    expect(2 * ccy + t.y).toBe(vbCy);
    const t3 = centerContent(vbCx, vbCy, 3, ccx, ccy);
    expect(3 * ccx + t3.x).toBe(vbCx);
    expect(3 * ccy + t3.y).toBe(vbCy);
  });

  it('fitZoom: min(vb.w/cw, vb.h/ch), keine NaN bei degenerater Box', () => {
    const vb = { x: 0, y: 0, w: 200, h: 100 };
    expect(fitZoom(vb, { w: 50, h: 50 })).toBe(2);
    expect(fitZoom(vb, { w: 400, h: 100 })).toBe(0.5);
    /** Breit-zu-hoch vs. hoch-zu-breit: jeweils die kleinere Achse gewinnt. */
    expect(fitZoom(vb, { w: 100, h: 400 })).toBe(0.25);
    /** Degenerate Box (0×0) → als 1×1 behandelt (kein NaN), dann klemmen. */
    expect(fitZoom(vb, { w: 0, h: 0 })).toBe(100);
    expect(clampK(fitZoom(vb, { w: 0, h: 0 }))).toBe(MAX_K);
  });
});

describe('pinchStep (Task 21)', () => {
  it('(a) Anker-Invariante: mid === prevMid hält den Mittelpunkt fix', () => {
    const t0 = { x: 5, y: -3 };
    const mid = { x: 40, y: 30 };
    const t1 = pinchStep(t0, 2, mid, mid, 5);
    // Invariante: (mid − t)/k konstant über den Zoom-Schritt (k0 = 2 → k1 = 5).
    expect((mid.x - t1.x) / 5).toBeCloseTo((mid.x - t0.x) / 2, 10);
    expect((mid.y - t1.y) / 5).toBeCloseTo((mid.y - t0.y) / 2, 10);
    // Handrechnung: t' = mid − (5/2)·(mid − t0) = (40 − 87.5, 30 − 82.5).
    expect(t1.x).toBeCloseTo(-47.5, 10);
    expect(t1.y).toBeCloseTo(-52.5, 10);
  });

  it('(b) k1 = k0 → reine Translation um die Mittelpunkts-Differenz', () => {
    const t0 = { x: 0, y: 0 };
    const prevMid = { x: 10, y: 5 };
    const mid = { x: 12, y: 8 };
    const t1 = pinchStep(t0, 3, prevMid, mid, 3);
    expect(t1.x).toBeCloseTo(2, 10);
    expect(t1.y).toBeCloseTo(3, 10);
  });

  it('(c) kombiniert: Zoom UND Mittelpunkts-Verschiebung', () => {
    const t0 = { x: 6, y: -2 };
    const prevMid = { x: 20, y: 10 };
    const mid = { x: 23, y: 11 };
    const t1 = pinchStep(t0, 1, prevMid, mid, 2);
    // Handrechnung: Zoom-Anteil (Anker prevMid, Ratio 2) = (−8, −14);
    // Plus Mittelpunkts-Delta (3, 1) ⇒ (−5, −13).
    expect(t1.x).toBeCloseTo(-5, 10);
    expect(t1.y).toBeCloseTo(-13, 10);
    // Anker-Invariante gilt für den gesamten Schritt (k 1 → 2).
    expect((mid.x - t1.x) / 2).toBeCloseTo((prevMid.x - t0.x) / 1, 10);
    expect((mid.y - t1.y) / 2).toBeCloseTo((prevMid.y - t0.y) / 1, 10);
  });

  it('(d) Klemm-Grenzen: Anker gilt für den tatsächlichen k-Verhältniswert', () => {
    // k1 = 1000 → clampK → MAX_K: Verhältnis = 50/1 (kein 1000).
    const prevMid = { x: 10, y: 0 };
    const t0 = { x: 0, y: 0 };
    const t1 = pinchStep(t0, 1, prevMid, prevMid, 1000);
    expect(t1.x).toBeCloseTo(10 - MAX_K * 10, 10);
    expect((prevMid.x - t1.x) / MAX_K).toBeCloseTo(prevMid.x, 10);
    // k1 = 0.001 → clampK → MIN_K, k0 = 50: Verhältnis = 0.1/50.
    const t2 = pinchStep({ x: 0, y: 0 }, 50, prevMid, prevMid, 0.001);
    const ratio = MIN_K / 50;
    expect(t2.x).toBeCloseTo(prevMid.x - ratio * prevMid.x, 10);
    expect((prevMid.x - t2.x) / MIN_K).toBeCloseTo((prevMid.x - 0) / 50, 10);
  });

  it('(e) nicht-finite k-Werte → clampK normalisiert, kein NaN', () => {
    const t0 = { x: 1, y: 2 };
    const mid = { x: 5, y: 6 };
    const t1 = pinchStep(t0, Number.NaN, mid, mid, Number.POSITIVE_INFINITY);
    // clampK normalisiert *jeden* nicht-finiten Wert (NaN/±Inf) auf 1
    // ⇒ Ratio = 1/1 = 1, endliches Ergebnis; mit mid === prevMid ist
    // t' = t0 (keine Bewegung).
    expect(Number.isFinite(t1.x)).toBe(true);
    expect(Number.isFinite(t1.y)).toBe(true);
    expect(t1.x).toBe(1);
    expect(t1.y).toBe(2);
    // NaN in k1 → 1: Verhältnis = 1/k0.
    const t2 = pinchStep(t0, 2, mid, mid, Number.NaN);
    expect(Number.isFinite(t2.x)).toBe(true);
    expect(t2.x).toBeCloseTo(5 - (1 / 2) * (5 - 1), 10);
  });
});
