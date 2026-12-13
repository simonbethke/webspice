/**
 * Gestures for the `.tran` plot SVG of a read-only result tab
 * (2026-12-13 user request: "the user should have every possibility to
 * zoom into the graph"; gesture-model follow-up the same day; docs
 * „Behavior of `<app-root>`" → „Plot in the result tab" → „Plot
 * zoom/pan/units").
 *
 * The result-tab counterpart of `result-pan-zoom.ts`: **the same gesture
 * model** (4 px arm threshold, cursor classes from the first ≥ 1 px
 * move), but the transform lives in the plot **view state** (raw data
 * coordinates, `PlotView` in `sim/plot.ts`) instead of an SVG transform —
 * the host re-renders the plot with the new view.
 *
 * Since Task 56 the wiring lives with the `<ws-plot>` component (docs
 * „Plot component (Task 56)"): `attachPlotGestures` returns a handle
 * `{ detach, isDragging, rightClickCancel }` — `rightClickCancel()` is a
 * **one-shot flag**: set when a right-button press cancels a running
 * drag, consumed by the component's `contextmenu` handler (a
 * right-click during a running drag = cancel, **no context menu** —
 * Task 57 interplay).
 *
 * Gestures (2026-12-13 gesture model — plot and schematic share it):
 * - **Pan**: left-click + drag moves the visible section 1:1 with the
 *   pointer (unbounded; double-click resets). A press without a move
 *   stays a click on the legend entry; drags starting on a legend entry
 *   are ignored (the legend click keeps working). The `panning` class
 *   (→ `grab` cursor) lands on the first ≥ 1 px move.
 * - **Rect-select zoom**: middle-click + drag spans a dashed rectangle
 *   (`[data-plot-selection]`): the overlay always shows the **raw rect
 *   from the press corner to the pointer** (2026-12-13 raw-rect rule —
 *   no aspect lock, no dimension clamping, all four drag directions). A
 *   degenerate drag (one dimension 0) zooms nothing. The `rect-drag`
 *   class (→ `crosshair` cursor) runs from the first ≥ 1 px move. On
 *   release the rect's **center goes to the view center**: the rect's
 *   data range becomes the new view (literal "cover"), safety-clamped
 *   to the full data range.
 * - **Right-click cancels** a running drag (`button: 2`).
 * - **Mouse-wheel zoom**: centered on the cursor; over the y-axis strip
 *   (left margin) only y scales — and zooms **freely** (user exception);
 *   over the x-axis strip (bottom margin) only x, clamped to the full
 *   time width; anywhere else both axes with **one uniform factor**
 *   (2026-12-13 follow-up — the aspect ratio of the zoom factor never
 *   changes via the wheel): the factor applies **as-is** in both
 *   directions — zoom-out is **unbounded** (the view may pass the full
 *   data range on both x sides; the background grid stops at the data
 *   boundary), **y is never clamped in the plot region** (vertical
 *   zooming may pass the curve's max ranges).
 * - **Two-finger pinch**: the two-pointer model of `result-pan-zoom.ts`
 *   adapted to the data-coordinate view (the `viewport.ts` pure
 *   functions do not apply — the math is local): the distance ratio
 *   scales the visible span anchored at the pinch midpoint, the
 *   midpoint shift pans 1:1; the pinch follows the **same unbounded
 *   uniform rule** as the plot-region wheel (the factor applies as-is
 *   on both axes).
 * - **Double-click**: reset to the full data range (`setView(null)`).
 *
 * **Space-pan is removed** (2026-12-13 gesture model): no key
 * listeners, no `space-pan` class — clicks toggle legend entries at
 * any time.
 *
 * The selection-rectangle colors are an interaction affordance (like the
 * plan grid in `result-pan-zoom.ts`) — not render-config values.
 */

import type { RenderConfig } from '../../../render/render';
import {
  PlotModel,
  PlotView,
  plotMarginsFor,
  plotPixelToData,
} from '../../../sim/plot';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Drag arm threshold (client pixels; same value as `<ws-canvas>` /
 * `result-pan-zoom.ts`): a press without a move stays a click on the
 * target (legend entry), the gesture only arms after the threshold.
 */
const ARM_THRESHOLD_PX = 4;

/** The cursor class (`panning` = grab, `rect-drag` = crosshair) appears
 *  from the first move of at least this many pixels — a plain click
 *  never changes the cursor (same rule as `result-pan-zoom.ts`). */
const CURSOR_THRESHOLD_PX = 1;

/** Selection-rectangle colors (interaction affordance, not render config). */
const SELECT_STROKE = '#ECE5DA';
const SELECT_FILL = 'rgba(236,229,218,0.08)';

/**
 * Mouse-wheel zoom: the continuous zoom factor
 * is `exp(delta × WHEEL_ZOOM_PER_PX)` per normalized pixel (a ~100 px
 * wheel notch → ~16 % per step); per-event `delta` is capped so a
 * trackpad fling never jumps further than ~e^0.9 ≈ 2.5×. A zoomed span
 * at or below `MIN_VIEW_RELATIVE_SPAN × max(|min|, |max|, 1)` is
 * refused — the view never collapses (double-click resets).
 */
const WHEEL_ZOOM_PER_PX = 0.0015;
const WHEEL_MAX_DELTA_PX = 600;
const MIN_VIEW_RELATIVE_SPAN = 1e-12;

/** A client/viewBox point. */
interface Point {
  x: number;
  y: number;
}

/**
 * Host contract: the current view/model plus the re-render callback. The
 * app root keeps the view per result tab (`null` = full range) and calls
 * `renderPlotForSelection` from `setView`.
 */
export interface PlotGestureHost {
  getView: () => PlotView | null;
  getModel: () => PlotModel | null;
  setView: (view: PlotView | null) => void;
}

/**
 * Handle returned by `attachPlotGestures` (Task 56, docs „Plot
 * component (Task 56)"): `detach()` removes all listeners;
 * `isDragging()` reports a running drag; `rightClickCancel()` is the
 * **one-shot flag** for the context-menu suppression — `true` when a
 * right-button press just canceled a running drag (consumed on read).
 */
export interface PlotGestureHandle {
  /** Removes all listeners (and any running selection overlay). */
  detach: () => void;
  /** `true` while a pan/rect/pinch drag runs. */
  isDragging: () => boolean;
  /** Consumes the right-click-canceled-a-drag flag (one-shot). */
  rightClickCancel: () => boolean;
}

/**
 * Attach the plot gestures to the `.tran` plot `svg`. Returns the
 * handle `{ detach, isDragging, rightClickCancel }` (Task 56 — the
 * `<ws-plot>` component consumes it).
 */
export function attachPlotGestures(
  svg: SVGSVGElement,
  host: PlotGestureHost,
  config: RenderConfig,
): PlotGestureHandle {
  /** Gesture mode: left-drag pan, middle-drag rect, two-finger pinch. */
  let mode: 'pan' | 'rect' | 'pinch' | null = null;
  /** All active pointers: `pointerId →` last position (client pixels). */
  const pointers = new Map<number, Point>();
  /** Press position per pointer (threshold reference). */
  const downClient = new Map<number, Point>();
  /** The single-drag pointer (pan/rect); `null` while pinching. */
  let activeId: number | null = null;
  /** Drag armed (threshold crossed) — from here the move has an effect. */
  let armed = false;
  /** The selection overlay rect (rect mode; null when not running). */
  let selectionEl: SVGRectElement | null = null;
  /** Raw view at arm time (pan reference — absolute panning, no drift). */
  let panStartView: PlotView | null = null;
  /** Pinch reference: previous midpoint (client pixels) + distance. */
  let pinchState: { prevMid: Point; dist: number } | null = null;
  /** One-shot flag: a right-button press just canceled a running drag
   *  (Task 56/57 interplay — the component's `contextmenu` handler
   *  consumes it to suppress the menu). */
  let rightClickCanceled = false;

  /**
   * The current view in **raw** data coordinates, derived from the model's
   * display domain (raw = display / `xUnitScale` + `xOrigin`); `null`
   * when no plot is drawn.
   */
  const currentRawView = (): PlotView | null => {
    const model = host.getModel();
    if (model === null || !model.drawn) return null;
    return {
      xMin: model.xMin / model.xUnitScale + model.xOrigin,
      xMax: model.xMax / model.xUnitScale + model.xOrigin,
      yMin: model.yMin,
      yMax: model.yMax,
    };
  };

  /** viewBox size (renderPlot sets `0 0 width height`); fallback: box. */
  const viewBoxSize = (): { w: number; h: number } => {
    const raw = svg.getAttribute('viewBox');
    if (raw !== null) {
      const parts = raw.split(/[\s,]+/).map(Number);
      if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0) {
        return { w: parts[2], h: parts[3] };
      }
    }
    const box = svg.getBoundingClientRect();
    return { w: box.width, h: box.height };
  };

  /** Client pixels → svg viewBox units (uniform scale; the box keeps the
   *  viewBox ratio). No layout (jsdom without stub) → unchanged. */
  const clientToSvg = (p: Point): Point => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return p;
    const vb = viewBoxSize();
    const scale = vb.w / box.width;
    return { x: (p.x - box.left) * scale, y: (p.y - box.top) * scale };
  };

  /**
   * The selection rectangle for a drag (press → current, client pixels)
   * — the 2026-12-13 **raw-rect rule**: the overlay always shows the
   * raw rect from the press corner to the pointer (no aspect lock, no
   * dimension clamping — all four drag directions). A **degenerate
   * offset** (one dimension 0) returns `null` — the release zooms
   * nothing.
   */
  const rectFromDrag = (
    a: Point,
    b: Point,
  ): { x: number; y: number; width: number; height: number } | null => {
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    if (!(w > 0) || !(h > 0)) return null; // degenerate → no zoom
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: w, height: h };
  };

  /**
   * Edge clamp of one axis to the full data range (2026-12-13
   * gesture-model follow-up): `newMin = max(dataMin, newMin)`,
   * `newMax = min(dataMax, newMax)` — the anchor stays fixed until the
   * view edge reaches the data edge, then the window slides; a factor
   * covering the data on both sides snaps to the full range. `null`
   * when the clamped span is invalid (view fully outside the data).
   */
  const clampAxisToFull = (
    min: number,
    max: number,
    lo: number,
    hi: number,
  ): { min: number; max: number } | null => {
    const cMin = Math.max(lo, min);
    const cMax = Math.min(hi, max);
    if (
      !Number.isFinite(cMin) ||
      !Number.isFinite(cMax) ||
      !(cMax > cMin)
    ) {
      return null;
    }
    return { min: cMin, max: cMax };
  };

  /** True when both raw views are identical (skip no-op re-renders). */
  const sameView = (a: PlotView, b: PlotView): boolean =>
    a.xMin === b.xMin &&
    a.xMax === b.xMax &&
    a.yMin === b.yMin &&
    a.yMax === b.yMax;

  /**
   * Client point → fraction inside the plot rect (`fx`/`fy` in `[0..1]`,
   * `fy` = 0 at the plot bottom, growing upwards with the data y).
   * `null` without layout (jsdom) or with a degenerate plot rect.
   */
  const clientToPlotFrac = (p: Point): { fx: number; fy: number } | null => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const vb = viewBoxSize();
    const scale = vb.w / box.width;
    const px = (p.x - box.left) * scale;
    const py = (p.y - box.top) * scale;
    const margins = plotMarginsFor(config.plotFontSize);
    const plotW = vb.w - margins.left - margins.right;
    const plotH = vb.h - margins.top - margins.bottom;
    if (plotW <= 0 || plotH <= 0) return null;
    return {
      fx: (px - margins.left) / plotW,
      fy: (vb.h - margins.bottom - py) / plotH,
    };
  };

  const ensureSelectionEl = (): SVGRectElement => {
    if (selectionEl === null) {
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('data-plot-selection', '');
      rect.setAttribute('fill', SELECT_FILL);
      rect.setAttribute('stroke', SELECT_STROKE);
      rect.setAttribute('stroke-dasharray', '4 3');
      rect.setAttribute('stroke-width', '1');
      svg.appendChild(rect);
      selectionEl = rect;
    }
    return selectionEl;
  };

  const removeSelectionEl = (): void => {
    if (selectionEl !== null) {
      selectionEl.remove();
      selectionEl = null;
    }
  };

  const setPointerCaptureGuarded = (pointerId: number): void => {
    if (typeof svg.setPointerCapture !== 'function') return;
    try {
      svg.setPointerCapture(pointerId);
    } catch (_err) {
      // Capture refused → the gesture still runs without capture.
    }
  };

  const releasePointerCaptureGuarded = (pointerId: number): void => {
    if (
      typeof svg.hasPointerCapture !== 'function' ||
      !svg.hasPointerCapture(pointerId) ||
      typeof svg.releasePointerCapture !== 'function'
    ) {
      return;
    }
    try {
      svg.releasePointerCapture(pointerId);
    } catch (_err) {
      // Ignore — the gesture is over anyway.
    }
  };

  const endDrag = (): void => {
    mode = null;
    activeId = null;
    armed = false;
    pointers.clear();
    downClient.clear();
    panStartView = null;
    pinchState = null;
    svg.classList.remove('panning');
    svg.classList.remove('rect-drag');
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button === 2) {
      // Right-click cancels a running drag: the selection overlay is
      // removed and the release zooms nothing; a running pan/pinch drag
      // ends without further view updates. Without a running drag the
      // right button does nothing.
      if (mode !== null) {
        endDrag();
        removeSelectionEl();
        // Task 56/57 interplay: the upcoming `contextmenu` event must
        // not open the context menu (right-click during a drag = cancel).
        rightClickCanceled = true;
      }
      return;
    }
    if (ev.button === 1) {
      // Middle-button drag = rect-select zoom (2026-12-13 gesture
      // model); `preventDefault` suppresses the browser auto-scroll.
      // The middle button is never a legend action — rect anywhere.
      if (mode !== null) return;
      mode = 'rect';
      activeId = ev.pointerId;
      armed = false;
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      downClient.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    if (ev.target instanceof Element && ev.target.closest('[data-legend-entry]') !== null) {
      // The legend click keeps working: a left-drag starting on a
      // legend entry is ignored entirely.
      return;
    }
    if (mode === 'rect' || mode === 'pinch') return; // owned by the other gesture
    if (pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    downClient.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2 && mode === 'pan') {
      // Second finger → pinch (the two-pointer model of
      // `result-pan-zoom.ts`): both fingers capture immediately, the
      // pan reference is dropped.
      mode = 'pinch';
      activeId = null;
      armed = false;
      panStartView = null;
      pinchState = null;
      for (const id of pointers.keys()) {
        setPointerCaptureGuarded(id);
      }
      // A pinch is a drag — grab cursor from the start.
      svg.classList.add('panning');
      return;
    }
    if (mode === null) {
      // First pointer: pan candidate (arms at the 4 px threshold; no
      // capture yet — a plain click stays a click).
      mode = 'pan';
      activeId = ev.pointerId;
      armed = false;
    }
    ev.preventDefault();
  };

  const onPointerMove = (ev: PointerEvent): void => {
    const id = ev.pointerId;
    if (mode === 'pinch') {
      if (!pointers.has(id)) return;
      pointers.set(id, { x: ev.clientX, y: ev.clientY });
      if (pointers.size < 2) return;
      onPinchMove();
      return;
    }
    if (mode !== 'pan' && mode !== 'rect') return;
    if (id !== activeId) return;
    const down = downClient.get(id);
    if (down === undefined) return;
    pointers.set(id, { x: ev.clientX, y: ev.clientY });
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
    if (!armed) {
      // Cursor class from the first ≥ 1 px move (a plain click never
      // changes the cursor — same rule as the schematic pan).
      if (moved >= CURSOR_THRESHOLD_PX) {
        svg.classList.add(mode === 'rect' ? 'rect-drag' : 'panning');
      }
      if (moved < ARM_THRESHOLD_PX) return;
      armed = true;
      // Late capture (guarded — jsdom has no pointer capture).
      setPointerCaptureGuarded(id);
      if (mode === 'pan') {
        panStartView = currentRawView();
      }
      // The rect overlay is created below — only once the rectangle is
      // non-degenerate (a degenerate drag shows no overlay at all).
    }
    if (mode === 'rect') {
      // Overlay rectangle between the press and the current position
      // (viewBox units) — the gesture-model rule (viewport aspect, no
      // dimension beyond the mouse offset), so the overlay shows exactly
      // the rectangle the release zooms into. A degenerate drag has no
      // overlay (the release zooms nothing).
      const locked = rectFromDrag(down, { x: ev.clientX, y: ev.clientY });
      if (locked === null) return;
      const rect = ensureSelectionEl();
      // Client pixels → viewBox units (uniform scale; corners stay corners).
      const pa = clientToSvg({ x: locked.x, y: locked.y });
      const pb = clientToSvg({ x: locked.x + locked.width, y: locked.y + locked.height });
      rect.setAttribute('x', String(pa.x));
      rect.setAttribute('y', String(pa.y));
      rect.setAttribute('width', String(Math.abs(pb.x - pa.x)));
      rect.setAttribute('height', String(Math.abs(pb.y - pa.y)));
      return;
    }
    // Pan: move the view 1:1 with the pointer (absolute from the press
    // position — no drift). The content follows the pointer: dragging
    // right lowers `xMin`, dragging **down raises** `yMin`/`yMax` —
    // screen y grows downwards while the data y grows upwards.
    const model = host.getModel();
    const start = panStartView;
    if (model === null || !model.drawn || start === null) return;
    const margins = plotMarginsFor(config.plotFontSize);
    const vb = viewBoxSize();
    const plotW = vb.w - margins.left - margins.right;
    const plotH = vb.h - margins.top - margins.bottom;
    if (plotW <= 0 || plotH <= 0) return;
    const a = clientToSvg(down);
    const b = clientToSvg({ x: ev.clientX, y: ev.clientY });
    const dxDisplay = (-(b.x - a.x) * (model.xMax - model.xMin)) / plotW;
    const dyDisplay = ((b.y - a.y) * (model.yMax - model.yMin)) / plotH;
    host.setView({
      xMin: start.xMin + dxDisplay / model.xUnitScale,
      xMax: start.xMax + dxDisplay / model.xUnitScale,
      yMin: start.yMin + dyDisplay,
      yMax: start.yMax + dyDisplay,
    });
  };

  /** One pinch step: distance ratio → **uniform span factor** for both
   *  axes (anchored at the previous midpoint; 2026-12-13 follow-up —
   *  the same model as the plot-region wheel: the factor applies as-is
   *  in both directions, zoom-out unbounded), midpoint shift → 1:1 pan. */
  const onPinchMove = (): void => {
    const view = currentRawView();
    if (view === null) return;
    const it = pointers.values();
    const first = it.next();
    const second = it.next();
    if (first.done || second.done) return;
    const a = first.value;
    const b = second.value;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!(dist > 0) || !Number.isFinite(dist)) return;
    if (pinchState === null) {
      pinchState = { prevMid: mid, dist };
      return;
    }
    const r = dist / pinchState.dist;
    const f0 = clientToPlotFrac(pinchState.prevMid);
    const f1 = clientToPlotFrac(mid);
    if (!Number.isFinite(r) || r <= 0 || f0 === null || f1 === null) {
      pinchState = { prevMid: mid, dist };
      return;
    }
    // Anchor: the data point under the previous midpoint.
    const ax = view.xMin + f0.fx * (view.xMax - view.xMin);
    const ay = view.yMin + f0.fy * (view.yMax - view.yMin);
    // Uniform factor for both axes (2026-12-13 follow-up — the same
    // model as the plot-region wheel): applies as-is in both directions —
    // zoom-out is unbounded (the view may pass the data range; the grid
    // clip marks the boundary).
    const f = 1 / r;
    // Fingers apart (r > 1) → span shrinks (zoom in); together → grows.
    let xMin = ax - (ax - view.xMin) * f;
    let xMax = ax + (view.xMax - ax) * f;
    let yMin = ay - (ay - view.yMin) * f;
    let yMax = ay + (view.yMax - ay) * f;
    if (!(xMax > xMin) || !(yMax > yMin)) return;
    // Degeneracy guard (same scale idea as the wheel zoom).
    if (
      xMax - xMin <=
      MIN_VIEW_RELATIVE_SPAN * Math.max(Math.abs(xMin), Math.abs(xMax), 1)
    ) {
      return;
    }
    if (
      yMax - yMin <=
      MIN_VIEW_RELATIVE_SPAN * Math.max(Math.abs(yMin), Math.abs(yMax), 1)
    ) {
      return;
    }
    // Pan: the anchor moves to the current midpoint (unbounded — like
    // the one-finger pan; no per-axis edge clamp here).
    const bx = xMin + f1.fx * (xMax - xMin);
    const by = yMin + f1.fy * (yMax - yMin);
    xMin += ax - bx;
    xMax += ax - bx;
    yMin += ay - by;
    yMax += ay - by;
    const next: PlotView = { xMin, xMax, yMin, yMax };
    if (!sameView(next, view)) host.setView(next);
    pinchState = { prevMid: mid, dist };
  };

  const onPointerUp = (ev: PointerEvent): void => {
    const id = ev.pointerId;
    if (mode === 'rect') {
      if (id !== activeId) return;
      releasePointerCaptureGuarded(id);
      const wasArmed = armed;
      const down = downClient.get(id) ?? null;
      endDrag();
      removeSelectionEl();
      // A press without a move stays a click (no zoom).
      if (!wasArmed || down === null) return;
      const model = host.getModel();
      if (model === null || !model.drawn) return;
      const locked = rectFromDrag(down, { x: ev.clientX, y: ev.clientY });
      // Degenerate drag → no zoom (like a click).
      if (locked === null) return;
      // The two corners of the rectangle (the same geometry the overlay
      // showed) → display coordinates → raw view, safety-clamped to the
      // full data range (the press point may lie in an axis margin →
      // extrapolated coordinates outside the data).
      const p1 = plotPixelToData(svg, model, config, locked.x, locked.y);
      const p2 = plotPixelToData(
        svg,
        model,
        config,
        locked.x + locked.width,
        locked.y + locked.height,
      );
      if (p1 === null || p2 === null) return;
      const toRaw = (p: { x: number; y: number }): { x: number; y: number } => ({
        x: p.x / model.xUnitScale + model.xOrigin,
        y: p.y,
      });
      const a = toRaw(p1);
      const b = toRaw(p2);
      const full = model.fullRange;
      const cx = clampAxisToFull(
        Math.min(a.x, b.x),
        Math.max(a.x, b.x),
        full.xMin,
        full.xMax,
      );
      const cy = clampAxisToFull(
        Math.min(a.y, b.y),
        Math.max(a.y, b.y),
        full.yMin,
        full.yMax,
      );
      if (cx === null || cy === null) return;
      host.setView({ xMin: cx.min, xMax: cx.max, yMin: cy.min, yMax: cy.max });
      return;
    }
    if (mode === 'pinch') {
      if (!pointers.has(id)) return;
      releasePointerCaptureGuarded(id);
      pointers.delete(id);
      downClient.delete(id);
      if (pointers.size === 0) {
        endDrag();
        return;
      }
      // 2 → 1: the pinch ends; the surviving finger pans on seamlessly.
      mode = 'pan';
      pinchState = null;
      const survivor = pointers.entries().next();
      if (!survivor.done) {
        activeId = survivor.value[0];
        downClient.set(activeId, { ...survivor.value[1] });
        panStartView = currentRawView();
        armed = true;
      }
      return;
    }
    if (mode !== 'pan' || id !== activeId) return;
    releasePointerCaptureGuarded(id);
    pointers.delete(id);
    downClient.delete(id);
    endDrag();
  };

  const onPointerCancel = (ev: PointerEvent): void => {
    if (mode === null) return;
    if (mode !== 'pinch' && ev.pointerId !== activeId) return;
    endDrag();
    removeSelectionEl();
  };

  const onDblClick = (): void => {
    // Reset to the full data range.
    host.setView(null);
  };

  /**
   * Mouse-wheel zoom: scrolling over the plot zooms **centered on the
   * cursor** (up = in, down = out). The drag/pinch owns the view while
   * it runs — the wheel is ignored during a gesture. Over the y-axis
   * strip (left margin) only y scales — and zooms **freely** (user
   * exception 2026-12-13); over the x-axis strip (bottom margin) only
   * x, clamped to the full time width; anywhere else both axes with
   * **one uniform factor** (2026-12-13 follow-up — the aspect ratio of
   * the zoom factor never changes via the wheel): the factor applies
   * **as-is** in both directions — zoom-out is unbounded (the view may
   * pass the data range; the grid clip marks the boundary), **y is
   * never clamped in the plot region** (vertical zooming may pass the
   * curve's max ranges).
   */
  const onWheel = (ev: WheelEvent): void => {
    if (mode !== null) return;
    // The page must not scroll behind the plot.
    ev.preventDefault();
    const model = host.getModel();
    if (model === null || !model.drawn) return;
    const view = currentRawView();
    if (view === null) return;
    // Normalize the delta to pixels: DOM_DELTA_PIXEL as-is,
    // DOM_DELTA_LINE × 16 px/line, DOM_DELTA_PAGE × ~a viewport.
    let delta = ev.deltaY;
    if (ev.deltaMode === 1) delta *= 16;
    else if (ev.deltaMode === 2) delta *= 400;
    if (!Number.isFinite(delta) || delta === 0) return;
    // Per-event bound: a trackpad fling (huge delta) zooms at most
    // ~e^0.9 ≈ 2.5× in one step.
    delta = Math.max(-WHEEL_MAX_DELTA_PX, Math.min(WHEEL_MAX_DELTA_PX, delta));
    // Up (delta < 0) → factor < 1 (zoom in); down → factor > 1 (out).
    const factor = Math.exp(delta * WHEEL_ZOOM_PER_PX);
    // Cursor anchor in raw data coordinates (display → raw for x).
    const anchor = plotPixelToData(svg, model, config, ev.clientX, ev.clientY);
    if (anchor === null) return;
    const ax = anchor.x / model.xUnitScale + model.xOrigin;
    const ay = anchor.y;
    /** One axis: keep `cursor` fixed, scale the span by `f`. */
    const zoomAxis = (
      min: number,
      max: number,
      cursor: number,
      f: number,
    ): { min: number; max: number } | null => {
      const newMin = cursor - (cursor - min) * f;
      const newMax = cursor + (max - cursor) * f;
      const span = newMax - newMin;
      if (!Number.isFinite(span) || !(span > 0)) return null;
      // Degeneracy guard (same scale idea as the plot's y check).
      if (span <= MIN_VIEW_RELATIVE_SPAN * Math.max(Math.abs(newMin), Math.abs(newMax), 1)) {
        return null;
      }
      return { min: newMin, max: newMax };
    };
    // Axis regions: the cursor over the y-axis strip (left margin —
    // where the y tick labels are) scales **only y**; over the x-axis
    // strip (bottom margin — where the x tick labels are) **only x**;
    // anywhere else both axes. The bottom-left corner belongs to the
    // y strip (checked first). The anchor is the cursor data point
    // (extrapolated outside the plot rect), so the zoomed axis keeps the
    // cursor fixed.
    const margins = plotMarginsFor(config.plotFontSize);
    const vb = viewBoxSize();
    const p = clientToSvg({ x: ev.clientX, y: ev.clientY });
    const full = model.fullRange;
    if (p.x < margins.left) {
      // Y-axis strip: only y scales, x stays untouched — and y zooms
      // **freely** (no clamp; explicit user exception).
      const zy = zoomAxis(view.yMin, view.yMax, ay, factor);
      if (zy === null) return;
      host.setView({ xMin: view.xMin, xMax: view.xMax, yMin: zy.min, yMax: zy.max });
      return;
    }
    if (p.y > vb.h - margins.bottom) {
      // X-axis strip: only x scales, y stays untouched; x stays clamped
      // to the full time width.
      const zx = zoomAxis(view.xMin, view.xMax, ax, factor);
      if (zx === null) return;
      const cx = clampAxisToFull(zx.min, zx.max, full.xMin, full.xMax);
      if (cx === null) return;
      const next: PlotView = {
        xMin: cx.min,
        xMax: cx.max,
        yMin: view.yMin,
        yMax: view.yMax,
      };
      // No-op guard (same as the plot region): the clamp leaving the
      // view unchanged (zooming out from the full time width) skips
      // the re-render.
      if (sameView(next, view)) return;
      host.setView(next);
      return;
    }
    // Plot region (and the top/right margins): one uniform factor for
    // both axes — the aspect ratio of the zoom factor never changes via
    // the wheel. The factor applies **as-is** in both directions:
    // zoom-out is unbounded (the view may pass the full data range on
    // both x sides — the grid clip marks the data boundary). y is never
    // clamped here.
    const f = factor;
    const zx = zoomAxis(view.xMin, view.xMax, ax, f);
    const zy = zoomAxis(view.yMin, view.yMax, ay, f);
    if (zx === null || zy === null) return;
    const next: PlotView = { xMin: zx.min, xMax: zx.max, yMin: zy.min, yMax: zy.max };
    if (sameView(next, view)) return;
    host.setView(next);
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerCancel);
  svg.addEventListener('dblclick', onDblClick);
  // `passive: false` so `preventDefault` suppresses the page scroll.
  svg.addEventListener('wheel', onWheel, { passive: false });

  return {
    detach: () => {
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerup', onPointerUp);
      svg.removeEventListener('pointercancel', onPointerCancel);
      svg.removeEventListener('dblclick', onDblClick);
      svg.removeEventListener('wheel', onWheel);
      svg.classList.remove('panning');
      svg.classList.remove('rect-drag');
      removeSelectionEl();
    },
    isDragging: () => mode !== null,
    rightClickCancel: () => {
      const value = rightClickCanceled;
      rightClickCanceled = false;
      return value;
    },
  };
}