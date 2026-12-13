/**
 * Viewport math of `<ws-canvas>` (Task 17; moved from
 * `<schematic-viewer>` in Task 45, unchanged).
 *
 * Pure model — no DOM, no browser globals:
 *   screen = S * (k * x + t)
 * with `S` = CTM scale (client pixels per viewBox unit), `k` = zoom factor,
 * `t` = translation in viewBox units. All functions in this file
 * work in **viewBox units** (before the viewport transform, after the
 * `svg.getScreenCTM()` mapping).
 *
 * Consequences (docs "Behavior" → Pan/Zoom, "Required test cases"):
 * - Pan 1:1 with the mouse at **every** `k`: a mouse movement of `Δclient` (px)
 *   shifts `t` by `Δclient / S` — independent of `k` (because the
 *   transform is `screen = S*(k*x + t)`).
 * - Zoom with anchor `r` (point under the cursor in viewBox units):
 *   the invariant is: `(r - t) / k` stays the same across all
 *   zoom steps   ⇒   `t' = r - (k1/k0) * (r - t0)`.
 * - 1:1/Fit: the content center `cc` should move to the viewBox
 *   center: `t = vbCenter - k * cc`.
 */

export const MIN_K = 0.1;
export const MAX_K = 50;

export interface Point {
  x: number;
  y: number;
}

/** viewBox corner point + extent (in viewBox units). */
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Clamps the zoom factor to `[MIN_K, MAX_K]`; non-finite values
 * (NaN/±Infinity) are normalized to 1 so that `transform` never
 * becomes `NaN` (viewport breakage).
 */
export function clampK(k: number): number {
  if (!Number.isFinite(k)) return 1;
  return Math.min(MAX_K, Math.max(MIN_K, k));
}

/**
 * Pan delta: mouse movement in client pixels → translation delta in
 * viewBox units. `pxPerUnit` = client pixels per viewBox unit
 * (scale from `svg.getScreenCTM()`, e.g. `Math.hypot(ctm.a, ctm.c)`).
 *
 * Independent of the current zoom factor: the result is added DIRECTLY
 * to `t` (see model formula above) ⇒ 1:1 at every `k`.
 */
export function panDelta(
  dxClientPx: number,
  dyClientPx: number,
  pxPerUnit: number
): Point {
  const s = pxPerUnit > 0 ? pxPerUnit : 1;
  return { x: dxClientPx / s, y: dyClientPx / s };
}

/**
 * New translation target `t'` for zoom `k0 → k1` with fixed anchor `r`
 * (both in viewBox units): `t' = r - (k1/k0)·(r - t0)` — preserves
 * the invariant `(r - t)/k` (wheel zoom keeps the cursor point fixed).
 */
export function zoomTarget(
  t0: Point,
  k0: number,
  k1: number,
  r: Point
): Point {
  const ratio = k1 / k0;
  return {
    x: r.x - ratio * (r.x - t0.x),
    y: r.y - ratio * (r.y - t0.y),
  };
}

/**
 * New translation `t'` for a two-finger pinch step (Task 21),
 * zoom `k0 → k1`, where the midpoint of the two pointers moves from
 * `prevMid` to `mid` (both in viewBox units):
 * `t' = mid − (k1/k0)·(prevMid − t)` — preserves the invariant "the
 * content point under the old midpoint stays under the new one"
 * (zoom keeps the midpoint fixed; a midpoint shift is
 * a 1:1 pan). `k0`/`k1` are normalized here via `clampK()`
 * (non-finite → 1); `k1` is normally already clamped outside
 * (the anchor then applies to the actually clamped ratio value).
 */
export function pinchStep(
  t: Point,
  k0: number,
  prevMid: Point,
  mid: Point,
  k1: number
): Point {
  const ratio = clampK(k1) / clampK(k0);
  return {
    x: mid.x - ratio * (prevMid.x - t.x),
    y: mid.y - ratio * (prevMid.y - t.y),
  };
}

/**
 * Translation that brings the content point `(ccx, ccy)` to the viewBox
 * center `(vbCx, vbCy)` at zoom `k`: `t = vbCenter - k·cc`.
 */
export function centerContent(
  vbCx: number,
  vbCy: number,
  k: number,
  ccx: number,
  ccy: number
): Point {
  return { x: vbCx - k * ccx, y: vbCy - k * ccy };
}

/**
 * Zoom factor that fits the box `box` (width/height in content units)
 * into the viewBox `vb` as large as possible: `min(vb.w/cw, vb.h/ch)`.
 * Degenerate boxes (width/height ≤ 0) are treated as 1×1 (no
 * NaN). Clamp the result beforehand with `clampK()`.
 */
export function fitZoom(
  vb: ViewBox,
  box: { w: number; h: number }
): number {
  const cw = box.w > 0 ? box.w : 1;
  const ch = box.h > 0 ? box.h : 1;
  return Math.min(vb.w / cw, vb.h / ch);
}

/** Margin of the plan grid around the visible world region, per side (2026-11-29). */
export const GRID_MARGIN = 0.25;

/** Rectangle (x/y top-left corner, w/h extent), world units. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Bounds of the plan grid (user request 2026-11-29: the grid should be
 * "wider" and "move along with the plan when zooming and panning").
 *
 * Visible world region from the model `screen = S·(k·x + t)`:
 * `x_world = (x_vb − t) / k`. The grid rectangle is this region
 * (the *visible* viewBox region — with `preserveAspectRatio`
 * `xMidYMid meet` it can be larger than the set `viewBox`,
 * see `visibleViewBox` — minus `t`, divided by `k`) plus 25 %
 * margin on each side (`GRID_MARGIN`) — so the grid extends
 * beyond the visible crop at every zoom level. Since the grid `<rect>` sits in the
 * viewport `<g>` (same transform as the plan), it moves along
 * automatically; this function only provides the (static)
 * world bounds.
 *
 * Pure; non-finite inputs (NaN/±Infinity, `k ≤ 0`) are normalized to
 * finite values (respectively `k = 1`) so that the rectangle
 * never becomes NaN.
 */
export function gridRect(vb: ViewBox, t: Point, k: number): Rect {
  const kf = Number.isFinite(k) && k > 0 ? k : 1;
  const vbx = finite(vb.x);
  const vby = finite(vb.y);
  const vw = finite(vb.w);
  const vh = finite(vb.h);
  const tx = finite(t.x);
  const ty = finite(t.y);
  const x0 = (vbx - tx) / kf;
  const y0 = (vby - ty) / kf;
  const w = vw / kf;
  const h = vh / kf;
  const mx = w * GRID_MARGIN;
  const my = h * GRID_MARGIN;
  return { x: x0 - mx, y: y0 - my, w: w + 2 * mx, h: h + 2 * my };
}

/**
 * Visible viewBox region under `preserveAspectRatio="xMidYMid
 * meet"` (Task 30: background grid covers the entire canvas area):
 * if the element aspect ratio (`ew`×`eh`, client pixels) differs from
 * the viewBox aspect ratio, the element shows **more** than the set
 * `viewBox` in the longer dimension (letterbox). The result is the
 * actually visible region — the viewBox enlarged in the looser
 * dimension, centered on both axes.
 *
 * Scale `s = min(ew/vw, eh/vh)`; visible extent `ew/s` (width)
 * or `eh/s` (height), offset `(visible − vb) / 2` per axis.
 * Same aspect ratio → `vb` unchanged (same values).
 *
 * Fallback (element or viewBox size non-finite or ≤ 0, e.g.
 * jsdom without layout): return `vb` unchanged (old behavior,
 * no NaN propagation).
 */
export function visibleViewBox(vb: ViewBox, ew: number, eh: number): ViewBox {
  const vbx = finite(vb.x);
  const vby = finite(vb.y);
  const vw = finite(vb.w);
  const vh = finite(vb.h);
  if (
    !Number.isFinite(ew) ||
    !Number.isFinite(eh) ||
    ew <= 0 ||
    eh <= 0 ||
    vw <= 0 ||
    vh <= 0
  ) {
    return { x: vbx, y: vby, w: vw, h: vh };
  }
  const s = Math.min(ew / vw, eh / vh);
  if (!Number.isFinite(s) || s <= 0) {
    return { x: vbx, y: vby, w: vw, h: vh };
  }
  const visW = ew / s;
  const visH = eh / s;
  return {
    x: vbx - (visW - vw) / 2,
    y: vby - (visH - vh) / 2,
    w: visW,
    h: visH,
  };
}

/**
 * Clip-aware visible viewBox (2026-12-13 bugfix; defensive fallback):
 * the rect-zoom frame for the case where the svg sits in a clip
 * wrapper `.result-schematic-area` that is **shorter than the svg**
 * (e.g. a min-height overflow state). `clipTop`/`clipHeight`
 * are the visible band in element pixels (wrapper ∩ svg rect, offset
 * from the svg's top edge). The frame is the band's region of the
 * visible viewBox (top-anchored: element pixel `y` maps to
 * `vis.y + y/s`, `s` = the element→viewBox scale of
 * `visibleViewBox`), width unchanged.
 *
 * Full clip (band covers the whole element) → equals `visibleViewBox`.
 * Degenerate band (≤ 0 height after clamping) or degenerate element →
 * `visibleViewBox` (fallback, no NaN propagation).
 */
export function clippedVisibleViewBox(
  vb: ViewBox,
  ew: number,
  eh: number,
  clipTop: number,
  clipHeight: number
): ViewBox {
  const vis = visibleViewBox(vb, ew, eh);
  const vw = finite(vb.w);
  const vh = finite(vb.h);
  if (
    !Number.isFinite(ew) ||
    !Number.isFinite(eh) ||
    ew <= 0 ||
    eh <= 0 ||
    vw <= 0 ||
    vh <= 0
  ) {
    return vis;
  }
  const s = Math.min(ew / vw, eh / vh);
  if (!Number.isFinite(s) || s <= 0) {
    return vis;
  }
  const top = Math.max(0, Math.min(finite(clipTop), eh));
  const bottom = Math.max(top, Math.min(top + finite(clipHeight), eh));
  const bandH = bottom - top;
  if (bandH <= 0) {
    return vis;
  }
  return {
    x: vis.x,
    y: vis.y + top / s,
    w: vis.w,
    h: bandH / s,
  };
}

/** Normalize non-finite numbers to `0` (no NaN propagation). */
function finite(v: number): number {
  return Number.isFinite(v) ? v : 0;
}
