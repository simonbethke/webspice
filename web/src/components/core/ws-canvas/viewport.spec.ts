/**
 * Unit tests for the viewport math (Task 17) + `pinchStep` (Task 21).
 *
 * Model: `screen = S * (k * x + t)` (S = CTM scale, k = zoom, t =
 * translation in viewBox units). This yields the three invariants
 * asserted here (docs "Required test
 * cases" → Task 17):
 *   1. Pan: `Δt = Δclient / S` — 1:1 with the mouse, independent of `k`.
 *   2. Wheel zoom anchor: `(r − t)/k` is invariant.
 *   3. 1:1/Fit: content center lands in the viewBox center;
 *      fit factor = `min(vb.w/cw, vb.h/ch)`.
 */

import {
  GRID_MARGIN,
  MAX_K,
  MIN_K,
  centerContent,
  clampK,
  clippedVisibleViewBox,
  fitZoom,
  gridRect,
  panDelta,
  pinchStep,
  visibleViewBox,
  zoomTarget,
} from './viewport';

describe('viewport math (Task 17)', () => {
  it('MIN_K/MAX_K stay at 0.1 … 50', () => {
    expect(MIN_K).toBe(0.1);
    expect(MAX_K).toBe(50);
  });

  it('clampK clamps to [MIN_K, MAX_K] and normalizes non-finite values', () => {
    expect(clampK(0.05)).toBe(MIN_K);
    expect(clampK(0.1)).toBe(MIN_K);
    expect(clampK(50)).toBe(MAX_K);
    expect(clampK(1000)).toBe(MAX_K);
    expect(clampK(2.5)).toBe(2.5);
    expect(clampK(NaN)).toBe(1);
    expect(clampK(Infinity)).toBe(1);
  });

  it('panDelta: Δt = Δclient/S — independent of the zoom factor (1:1)', () => {
    /**
     * Pan regression (Task 17): 100 px mouse movement at CTM scale 2
     * ⇒ Δt = 50 viewBox units ⇒ screen distances S·Δt = 100 px,
     * at EVERY k (k=0.5 and k=2).
     * The old bug additionally divided by k (Δt = Δclient/(S·k)) —
     * asserted here: panDelta knows no `k`.
     */
    expect(panDelta(100, 100, 2)).toEqual({ x: 50, y: 50 });
    /** Scale 1 (1 px = 1 unit): 1:1 directly. */
    expect(panDelta(100, -50, 1)).toEqual({ x: 100, y: -50 });
    /** Scale 0.5 (zoomed-out image, e.g. 100 viewBox units on 50 px). */
    expect(panDelta(100, 100, 0.5)).toEqual({ x: 200, y: 200 });
    /** Degenerate: scale 0 (no CTM) → no divide-by-zero, S=1. */
    expect(panDelta(10, -10, 0)).toEqual({ x: 10, y: -10 });
  });

  it('zoomTarget: anchor invariant (r−t)/k across zoom steps', () => {
    const t0 = { x: 3, y: -4 };
    const r = { x: 50, y: 20 };

    /** Zoom in k0=1 → k1=2. */
    const t1 = zoomTarget(t0, 1, 2, r);
    /** Invariant: (r−t)/k stays constant (anchor `r` fixed). */
    expect((r.x - t1.x) / 2).toBeCloseTo((r.x - t0.x) / 1);
    expect((r.y - t1.y) / 2).toBeCloseTo((r.y - t0.y) / 1);
    /** Explicit: t' = r − (k1/k0)·(r − t0). */
    expect(t1.x).toBe(r.x - 2 * (r.x - t0.x));
    expect(t1.y).toBe(r.y - 2 * (r.y - t0.y));

    /** Zoom out k=2 → k=0.5 (not-k0=1 regression, Task 17). */
    const t2 = zoomTarget(t1, 2, 0.5, r);
    expect((r.x - t2.x) / 0.5).toBeCloseTo((r.x - t0.x) / 1);
    expect((r.y - t2.y) / 0.5).toBeCloseTo((r.y - t0.y) / 1);
    /** Two steps additive: k1/k0=2 then k2/k1=0.25 ⇒ net 0.5. */
    expect(t2.x).toBeCloseTo(r.x - 0.5 * (r.x - t0.x));
  });

  it('centerContent: content center → viewBox center', () => {
    const vbCx = 100;
    const vbCy = 80;
    const ccx = 60;
    const ccy = 40;
    const t = centerContent(vbCx, vbCy, 2, ccx, ccy);
    /** k·cc + t = vbCenter (for both k=1 and k=3). */
    expect(2 * ccx + t.x).toBe(vbCx);
    expect(2 * ccy + t.y).toBe(vbCy);
    const t3 = centerContent(vbCx, vbCy, 3, ccx, ccy);
    expect(3 * ccx + t3.x).toBe(vbCx);
    expect(3 * ccy + t3.y).toBe(vbCy);
  });

  it('fitZoom: min(vb.w/cw, vb.h/ch), no NaN for a degenerate box', () => {
    const vb = { x: 0, y: 0, w: 200, h: 100 };
    expect(fitZoom(vb, { w: 50, h: 50 })).toBe(2);
    expect(fitZoom(vb, { w: 400, h: 100 })).toBe(0.5);
    /** Wide-to-tall vs. tall-to-wide: the smaller axis wins in each case. */
    expect(fitZoom(vb, { w: 100, h: 400 })).toBe(0.25);
    /** Degenerate box (0×0) → treated as 1×1 (no NaN), then clamped. */
    expect(fitZoom(vb, { w: 0, h: 0 })).toBe(100);
    expect(clampK(fitZoom(vb, { w: 0, h: 0 }))).toBe(MAX_K);
  });
});

describe('pinchStep (Task 21)', () => {
  it('(a) anchor invariant: mid === prevMid keeps the midpoint fixed', () => {
    const t0 = { x: 5, y: -3 };
    const mid = { x: 40, y: 30 };
    const t1 = pinchStep(t0, 2, mid, mid, 5);
    // Invariant: (mid − t)/k constant across the zoom step (k0 = 2 → k1 = 5).
    expect((mid.x - t1.x) / 5).toBeCloseTo((mid.x - t0.x) / 2, 10);
    expect((mid.y - t1.y) / 5).toBeCloseTo((mid.y - t0.y) / 2, 10);
    // Hand calculation: t' = mid − (5/2)·(mid − t0) = (40 − 87.5, 30 − 82.5).
    expect(t1.x).toBeCloseTo(-47.5, 10);
    expect(t1.y).toBeCloseTo(-52.5, 10);
  });

  it('(b) k1 = k0 → pure translation by the midpoint difference', () => {
    const t0 = { x: 0, y: 0 };
    const prevMid = { x: 10, y: 5 };
    const mid = { x: 12, y: 8 };
    const t1 = pinchStep(t0, 3, prevMid, mid, 3);
    expect(t1.x).toBeCloseTo(2, 10);
    expect(t1.y).toBeCloseTo(3, 10);
  });

  it('(c) combined: zoom AND midpoint shift', () => {
    const t0 = { x: 6, y: -2 };
    const prevMid = { x: 20, y: 10 };
    const mid = { x: 23, y: 11 };
    const t1 = pinchStep(t0, 1, prevMid, mid, 2);
    // Hand calculation: zoom part (anchor prevMid, ratio 2) = (−8, −14);
    // plus midpoint delta (3, 1) ⇒ (−5, −13).
    expect(t1.x).toBeCloseTo(-5, 10);
    expect(t1.y).toBeCloseTo(-13, 10);
    // Anchor invariant holds for the entire step (k 1 → 2).
    expect((mid.x - t1.x) / 2).toBeCloseTo((prevMid.x - t0.x) / 1, 10);
    expect((mid.y - t1.y) / 2).toBeCloseTo((prevMid.y - t0.y) / 1, 10);
  });

  it('(d) clamped limits: anchor holds for the actual k-ratio value', () => {
    // k1 = 1000 → clampK → MAX_K: ratio = 50/1 (not 1000).
    const prevMid = { x: 10, y: 0 };
    const t0 = { x: 0, y: 0 };
    const t1 = pinchStep(t0, 1, prevMid, prevMid, 1000);
    expect(t1.x).toBeCloseTo(10 - MAX_K * 10, 10);
    expect((prevMid.x - t1.x) / MAX_K).toBeCloseTo(prevMid.x, 10);
    // k1 = 0.001 → clampK → MIN_K, k0 = 50: ratio = 0.1/50.
    const t2 = pinchStep({ x: 0, y: 0 }, 50, prevMid, prevMid, 0.001);
    const ratio = MIN_K / 50;
    expect(t2.x).toBeCloseTo(prevMid.x - ratio * prevMid.x, 10);
    expect((prevMid.x - t2.x) / MIN_K).toBeCloseTo((prevMid.x - 0) / 50, 10);
  });

  it('(e) non-finite k values → clampK normalizes, no NaN', () => {
    const t0 = { x: 1, y: 2 };
    const mid = { x: 5, y: 6 };
    const t1 = pinchStep(t0, Number.NaN, mid, mid, Number.POSITIVE_INFINITY);
    // clampK normalizes *every* non-finite value (NaN/±Inf) to 1
    // ⇒ ratio = 1/1 = 1, finite result; with mid === prevMid,
    // t' = t0 (no movement).
    expect(Number.isFinite(t1.x)).toBe(true);
    expect(Number.isFinite(t1.y)).toBe(true);
    expect(t1.x).toBe(1);
    expect(t1.y).toBe(2);
    // NaN in k1 → 1: ratio = 1/k0.
    const t2 = pinchStep(t0, 2, mid, mid, Number.NaN);
    expect(Number.isFinite(t2.x)).toBe(true);
    expect(t2.x).toBeCloseTo(5 - (1 / 2) * (5 - 1), 10);
  });
});

describe('gridRect (2026-11-29, user request: grid moves with the schematic)', () => {
  it('GRID_MARGIN stays at 25 %', () => {
    expect(GRID_MARGIN).toBe(0.25);
  });

  it('visible world region: (viewBox − t) / k', () => {
    const vb = { x: 0, y: 0, w: 100, h: 60 };
    const t = { x: 30, y: -10 };
    const k = 2;
    const r = gridRect(vb, t, k);
    /** Without margin: x0 = (0−30)/2 = −15, y0 = (0+10)/2 = 5, w = 50, h = 30. */
    const mx = 12.5; // 0.25 · (100/2)
    const my = 7.5; // 0.25 · (60/2)
    expect(r.x).toBe(-15 - mx);
    expect(r.y).toBe(5 - my);
    expect(r.w).toBe(50 + 2 * mx);
    expect(r.h).toBe(30 + 2 * my);
  });

  it('k = 1, t = 0: viewBox plus a 25 % margin on each side', () => {
    const vb = { x: 0, y: 0, w: 100, h: 60 };
    const r = gridRect(vb, { x: 0, y: 0 }, 1);
    expect(r.x).toBe(-25);
    expect(r.y).toBe(-15);
    expect(r.w).toBe(150);
    expect(r.h).toBe(90);
  });

  it('zoom level: at k=4, t=(20, 8) the grid covers the visible region plus margin', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    const t = { x: 20, y: 8 };
    const k = 4;
    const r = gridRect(vb, t, k);
    /** World region: x ∈ [(0−20)/4, (100−20)/4] = [−5, 20], y ∈ [−2, 23]. */
    const w = 100 / k; // 25
    const mx = w * GRID_MARGIN; // 6.25
    expect(r.x).toBe(-5 - mx);
    expect(r.w).toBe(w + 2 * mx);
    expect(r.y).toBe(-2 - 25 * GRID_MARGIN);
    expect(r.h).toBe(25 + 2 * 25 * GRID_MARGIN);
    /** Visible region lies entirely inside the grid (with margin). */
    expect(r.x <= -5 && r.x + r.w >= 20).toBe(true);
    expect(r.y <= -2 && r.y + r.h >= 23).toBe(true);
  });

  it('non-finite inputs → finite rect values (no NaN)', () => {
    const vb = { x: NaN, y: 0, w: Infinity, h: 60 };
    const r = gridRect(vb, { x: NaN, y: -Infinity }, Number.POSITIVE_INFINITY);
    /** k=±Inf/NaN → 1; NaN/±Inf from vb/t → 0 (no NaN propagation). */
    expect(Number.isFinite(r.x)).toBe(true);
    expect(Number.isFinite(r.y)).toBe(true);
    expect(Number.isFinite(r.w)).toBe(true);
    expect(Number.isFinite(r.h)).toBe(true);
    // k = 0 (division by 0) → k = 1, finite values;
    // x0 = (0−5)/1 = −5, margin 25 ⇒ x = −30;
    // y0 = (0−5)/1 = −5, margin 12.5 ⇒ y = −17.5.
    const r0 = gridRect({ x: 0, y: 0, w: 100, h: 50 }, { x: 5, y: 5 }, 0);
    expect(r0.x).toBe(-30);
    expect(r0.w).toBe(150);
    expect(r0.y).toBe(-17.5);
    expect(r0.h).toBe(75);
  });
});

describe('visibleViewBox (Task 30, letterbox fix: grid covers the whole area)', () => {
  it('same element/viewBox aspect ratio → vb unchanged', () => {
    const vb = { x: 10, y: 20, w: 100, h: 60 };
    const r = visibleViewBox(vb, 200, 120); // 2× as large, 5:3 like vb
    expect(r.x).toBe(vb.x);
    expect(r.y).toBe(vb.y);
    expect(r.w).toBe(vb.w);
    expect(r.h).toBe(vb.h);
  });

  it('portrait element (100×90 over vb 100×60) → height grows, width stays, centered', () => {
    const vb = { x: 0, y: 0, w: 100, h: 60 };
    const r = visibleViewBox(vb, 100, 90);
    /** s = min(100/100, 90/60) = 1 → visible 100×90, y offset −15. */
    expect(r.x).toBe(0);
    expect(r.y).toBeCloseTo(-15);
    expect(r.w).toBeCloseTo(100);
    expect(r.h).toBeCloseTo(90);
  });

  it('landscape element (150×60 over vb 100×60) → width grows, height stays, centered', () => {
    const vb = { x: 0, y: 0, w: 100, h: 60 };
    const r = visibleViewBox(vb, 150, 60);
    /** s = min(150/100, 60/60) = 1 → visible 150×60, x offset −25. */
    expect(r.x).toBeCloseTo(-25);
    expect(r.y).toBe(0);
    expect(r.w).toBeCloseTo(150);
    expect(r.h).toBeCloseTo(60);
  });

  it('portrait element with shifted vb (x=−10, y=5, 80×50), element 200×300', () => {
    const vb = { x: -10, y: 5, w: 80, h: 50 };
    const r = visibleViewBox(vb, 200, 300);
    /** s = min(200/80, 300/50) = 2.5 → visible 80×120, y offset −35. */
    expect(r.x).toBeCloseTo(-10);
    expect(r.y).toBeCloseTo(5 - 35);
    expect(r.w).toBeCloseTo(80);
    expect(r.h).toBeCloseTo(120);
  });

  it('0×0 or non-finite element size → fallback vb unchanged (no NaN)', () => {
    const vb = { x: 0, y: 0, w: 100, h: 60 };
    for (const [ew, eh] of [
      [0, 0],
      [0, 100],
      [100, 0],
      [NaN, 100],
      [100, NaN],
      [-10, 100],
    ] as const) {
      const r = visibleViewBox(vb, ew, eh);
      expect(Number.isFinite(r.x)).toBe(true);
      expect(Number.isFinite(r.y)).toBe(true);
      expect(Number.isFinite(r.w)).toBe(true);
      expect(Number.isFinite(r.h)).toBe(true);
      expect(r.x).toBe(vb.x);
      expect(r.y).toBe(vb.y);
      expect(r.w).toBe(vb.w);
      expect(r.h).toBe(vb.h);
    }
  });

  it('non-finite vb values + 0×0 element → finite fallback values (no NaN)', () => {
    const vb = { x: NaN, y: 0, w: Infinity, h: 60 };
    const r = visibleViewBox(vb, 0, 0);
    /** finite() normalizes: x → 0, w → 0 (≤ 0 → fallback). */
    expect(Number.isFinite(r.x)).toBe(true);
    expect(Number.isFinite(r.y)).toBe(true);
    expect(Number.isFinite(r.w)).toBe(true);
    expect(Number.isFinite(r.h)).toBe(true);
  });
});

describe('clippedVisibleViewBox (2026-12-13 bugfix: clip-wrapper-aware rect-zoom frame)', () => {
  it('full clip (band covers the whole element) → equals visibleViewBox', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    const r = clippedVisibleViewBox(vb, 400, 600, 0, 600);
    const vis = visibleViewBox(vb, 400, 600);
    expect(r.x).toBeCloseTo(vis.x);
    expect(r.y).toBeCloseTo(vis.y);
    expect(r.w).toBeCloseTo(vis.w);
    expect(r.h).toBeCloseTo(vis.h);
  });

  it('partial clip (top band of a taller svg) → top-anchored sub-region', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    // Element 400×600 → s = 4, visible {x: 0, y: −25, w: 100, h: 150};
    // the top 150 px band → y from −25, height 150/4 = 37.5.
    const r = clippedVisibleViewBox(vb, 400, 600, 0, 150);
    expect(r.x).toBeCloseTo(0);
    expect(r.y).toBeCloseTo(-25);
    expect(r.w).toBeCloseTo(100);
    expect(r.h).toBeCloseTo(37.5);
  });

  it('clip band offset into the element → y grows by clipTop/s', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    // Band from px 100, 100 px tall (element 400×600, s = 4):
    // y = −25 + 100/4 = 0, h = 100/4 = 25.
    const r = clippedVisibleViewBox(vb, 400, 600, 100, 100);
    expect(r.y).toBeCloseTo(0);
    expect(r.h).toBeCloseTo(25);
  });

  it('band clamped to the element bounds (negative top / past the bottom)', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    // top clamped to 0: band 0…150 → same as the partial-clip case.
    const a = clippedVisibleViewBox(vb, 400, 600, -50, 200);
    expect(a.y).toBeCloseTo(-25);
    expect(a.h).toBeCloseTo(50);
    // bottom clamped to eh: band 500…600 → y = −25 + 125 = 100, h = 25.
    const b = clippedVisibleViewBox(vb, 400, 600, 500, 1000);
    expect(b.y).toBeCloseTo(100);
    expect(b.h).toBeCloseTo(25);
  });

  it('degenerate band (0 height) or degenerate element → visibleViewBox fallback (no NaN)', () => {
    const vb = { x: 0, y: 0, w: 100, h: 100 };
    const vis = visibleViewBox(vb, 400, 600);
    const a = clippedVisibleViewBox(vb, 400, 600, 100, 0);
    expect(a.y).toBeCloseTo(vis.y);
    expect(a.h).toBeCloseTo(vis.h);
    // 0×0 element → visibleViewBox falls back to `vb` unchanged.
    const b = clippedVisibleViewBox(vb, 0, 0, 0, 0);
    expect(b.x).toBe(vb.x);
    expect(b.y).toBe(vb.y);
    expect(b.w).toBe(vb.w);
    expect(b.h).toBe(vb.h);
    // Non-finite band values → finite, no NaN propagation.
    const c = clippedVisibleViewBox(vb, 400, 600, NaN, Infinity);
    for (const n of [c.x, c.y, c.w, c.h]) {
      expect(Number.isFinite(n)).toBe(true);
    }
  });
});
