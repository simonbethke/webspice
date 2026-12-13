/**
 * Pan/zoom gestures for the schematic SVG of a read-only result tab
 * (Task 53 follow-up, user request 2026-12-12; docs „Read-only result
 * viewer"). Previously the result snapshot was static (v1).
 *
 * This module is the result-tab counterpart of `<ws-canvas>`: it wires
 * the **same gesture model** on a plain `<svg>` (the one `renderSchematic`
 * rendered into) and reuses the **same pure math** (`ws-canvas/viewport.ts`:
 * `panDelta` / `zoomTarget` / `pinchStep` / `clampK`). The transform
 * `translate(tx ty) scale(k)` lives on the viewport `<g>`, so labels,
 * hit targets and hints move with the plan.
 *
 * Gestures (mirrors `<ws-canvas>` + the 2026-12-13 gesture model):
 * - **Drag pan** with a 4 px start threshold: a press without a move
 *   stays a click on the hit targets (net wires / FLAG circles), so the
 *   `.tran` curve toggle and `.op` hover hints keep working. The pointer
 *   is captured only once the move crosses the threshold (late capture).
 *   The `panning` class (→ `grab` cursor) lands on the **first ≥ 1 px
 *   move**, not on pointerdown — a plain click never changes the cursor
 *   (Task 55).
 * - **Wheel zoom** around the cursor (factor 1.25, `k` clamped 0.1…50).
 * - **Two-finger pinch**: distance ratio → `k`, midpoint shift → 1:1 pan.
 * - **Middle-button rect zoom** (2026-12-13 gesture model): middle-click
 *   + drag spans a selection rectangle (overlay `[data-result-selection]`,
 *   `rect-drag` class → `crosshair` cursor) — the **same rule as the
 *   plot rect** (raw rect from the press corner to the pointer — no
 *   aspect lock, no dimension clamping, all four directions; a
 *   degenerate drag zooms nothing). The release **centers the rect**:
 *   contain fit + the rect world-center maps onto the viewBox center.
 *   A right-button press during a running drag cancels it.
 * - **Space-pan is removed** (2026-12-13 gesture model): no key
 *   listeners, no `space-pan` class — clicks toggle nets at any time.
 *
 * The snapshot carries the **plan grid** (Task 54 follow-up): the same
 * `<pattern>` (50×50 world units, 1-px `non-scaling-stroke` `#38220E`)
 * + `<rect class="plan-grid">` as first children of the viewport `<g>`
 * as `<ws-canvas>` (`installPlanGrid` there); the world bounds follow
 * every transform change via `gridRect(visibleViewBox(…))` + a
 * `ResizeObserver` (jsdom-guarded). The **pattern id is unique per
 * panel** (module counter — several result panels share one shadow
 * tree).
 *
 * Not a Stencil component — a plain attach function; since Task 56 the
 * wiring lives with the `<ws-result-panel>` component (docs „Result panel
 * component (Task 56)"): `attachResultPanZoom` returns the handle
 * `{ detach, isDragging, rightClickCancel, resetView }` —
 * `rightClickCancel()` is a **one-shot flag** (right-click during a
 * running drag = cancel, **no context menu** — Task 57 interplay),
 * `resetView()` restores the initial view (k=1/tx=0/ty=0, context menu
 * „Zoom to fit view").
 */

import {
  Point,
  ViewBox,
  clampK,
  clippedVisibleViewBox,
  gridRect,
  panDelta,
  pinchStep,
  visibleViewBox,
  zoomTarget,
} from '../ws-canvas/viewport';

/**
 * Pan-start threshold (client pixels; same value as `<ws-canvas>`): a
 * pointer drag becomes a pan (and captures the pointer) only after the
 * pointer moved at least this far from its press position — a plain
 * click (press + release in place) stays a click on the target.
 */
const PAN_START_THRESHOLD_PX = 4;

/**
 * Task 55: the `grab` cursor (the `panning` class) appears from the
 * first move of at least this many pixels — the pan itself still arms
 * at the 4 px threshold, so a plain click never changes the cursor.
 */
const DRAG_CURSOR_THRESHOLD_PX = 1;

/** Wheel zoom step factor (same as `<ws-canvas>`). */
const ZOOM_STEP = 1.25;

/**
 * Module counter for the grid `<pattern>` id (Task 54): several result
 * panels share one shadow tree, so the id must be unique per panel
 * (otherwise the `url(#…)` reference would collide).
 */
let gridSeq = 0;

interface PinchState {
  prevMid: Point;
  dist: number;
  k: number;
}

/**
 * Handle returned by `attachResultPanZoom` (Task 56, docs „Result panel
 * component (Task 56)"): `detach()` removes all listeners; `isDragging()`
 * reports a running drag; `rightClickCancel()` is the **one-shot flag**
 * for the context-menu suppression — `true` when a right-button press
 * just canceled a running drag (consumed on read); `resetView()` restores
 * the initial view (k=1/tx=0/ty=0).
 */
export interface ResultPanZoomHandle {
  /** Removes all listeners (and any running selection overlay). */
  detach: () => void;
  /** `true` while a pan/rect/pinch drag runs. */
  isDragging: () => boolean;
  /** Consumes the right-click-canceled-a-drag flag (one-shot). */
  rightClickCancel: () => boolean;
  /** Resets the transform to the initial view (k=1/tx=0/ty=0). */
  resetView: () => void;
}

/**
 * Attach pan/zoom gestures to a result-tab schematic `svg` whose viewport
 * `<g>` is `viewport` (the return value of `renderSchematic`). Returns the
 * handle `{ detach, isDragging, rightClickCancel, resetView }` (Task 56 —
 * the `<ws-result-panel>` component consumes it).
 */
export function attachResultPanZoom(
  svg: SVGSVGElement,
  viewport: SVGElement
): ResultPanZoomHandle {
  let k = 1;
  let tx = 0;
  let ty = 0;
  let panning = false;
  /** All active pointers: `pointerId →` last position (client pixels). */
  const pointers = new Map<number, Point>();
  /** Press position per pointer (threshold reference). */
  const downClient = new Map<number, Point>();
  /** Pointers that already crossed the threshold (pan + capture armed). */
  const panArmed = new Set<number>();
  let lastClient: Point | null = null;
  let pinchState: PinchState | null = null;
  /** The grid `<rect>` (Task 54); bounds re-set on every transform. */
  let gridRectEl: SVGRectElement | null = null;
  /** Middle-button rect-zoom drag (2026-12-13 gesture model). */
  let rectDrag: { pointerId: number; down: Point; armed: boolean } | null = null;
  /** The selection overlay rect (rect mode; null when not running). */
  let selectionEl: SVGRectElement | null = null;
  /** One-shot flag: a right-button press just canceled a running drag
   *  (Task 56/57 interplay — the component's `contextmenu` handler
   *  consumes it to suppress the menu). */
  let rightClickCanceled = false;

  const applyTransform = (): void => {
    viewport.setAttribute(
      'transform',
      `translate(${tx} ${ty}) scale(${k})`
    );
    applyGridRect();
  };

  /** The `viewBox` attribute of the snapshot `svg` (fallback 100×100). */
  const parseViewBox = (): ViewBox => {
    const raw = svg.getAttribute('viewBox');
    if (raw !== null) {
      const p = raw
        .split(/[\s,]+/)
        .filter((t) => t !== '')
        .map(Number);
      if (p.length === 4 && p.every((n) => Number.isFinite(n))) {
        return { x: p[0], y: p[1], w: p[2], h: p[3] };
      }
    }
    return { x: 0, y: 0, w: 100, h: 100 };
  };

  /**
   * Grid bounds (Task 54, mirrors `<ws-canvas>.applyGridRect`): the grid
   * `<rect>` covers the visible world region (`gridRect` of the visible
   * viewBox minus `t`, divided by `k`) plus margin. It lives inside the
   * viewport `<g>`, so it moves with the plan; only the world bounds are
   * re-set here. `getBoundingClientRect()` is 0×0 in jsdom (no layout) →
   * `visibleViewBox` falls back to the set `viewBox` (no NaN).
   */
  const applyGridRect = (): void => {
    if (gridRectEl === null) return;
    const box = svg.getBoundingClientRect();
    const r = gridRect(
      visibleViewBox(parseViewBox(), box.width, box.height),
      { x: tx, y: ty },
      k
    );
    gridRectEl.setAttribute('x', String(r.x));
    gridRectEl.setAttribute('y', String(r.y));
    gridRectEl.setAttribute('width', String(r.w));
    gridRectEl.setAttribute('height', String(r.h));
  };

  /**
   * Install the plan grid (Task 54, mirrors `<ws-canvas>.installPlanGrid`
   * with a **unique pattern id** — several result panels share one shadow
   * tree): `<pattern>` (50×50 world units, 1-px `non-scaling-stroke`
   * `#38220E`) + `<rect class="plan-grid">` as the FIRST children of the
   * viewport `<g>` (below all plan elements).
   */
  const installPlanGrid = (): void => {
    const ns = 'http://www.w3.org/2000/svg';
    const id = `plan-grid-${(gridSeq += 1)}`;
    const defs = document.createElementNS(ns, 'defs');
    const pattern = document.createElementNS(ns, 'pattern');
    pattern.setAttribute('id', id);
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    pattern.setAttribute('width', '50');
    pattern.setAttribute('height', '50');
    const line = document.createElementNS(ns, 'path');
    line.setAttribute('d', 'M 50 0 L 0 0 0 50');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#38220E');
    line.setAttribute('stroke-width', '1');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    pattern.appendChild(line);
    defs.appendChild(pattern);
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('class', 'plan-grid');
    rect.setAttribute('fill', `url(#${id})`);
    const first = viewport.firstChild;
    if (first === null) {
      viewport.appendChild(defs);
      viewport.appendChild(rect);
    } else {
      viewport.insertBefore(defs, first);
      viewport.insertBefore(rect, first);
    }
    gridRectEl = rect;
    applyGridRect();
  };

  installPlanGrid();

  /** Client pixels → viewBox coordinates (before the viewport transform).
   *  `getScreenCTM()` can be null (jsdom) → then the client point is
   *  returned unchanged (the math stays consistent, no NaN). */
  const clientToViewBox = (p: Point): Point => {
    const ctm = svg.getScreenCTM();
    if (ctm === null) return p;
    const inv = ctm.inverse();
    return {
      x: inv.a * p.x + inv.c * p.y + inv.e,
      y: inv.b * p.x + inv.d * p.y + inv.f,
    };
  };

  /** Zoom around the anchor `c` (viewBox units); `k` clamped 0.1…50. */
  const zoomAt = (c: Point, factor: number): void => {
    const k0 = k;
    const k1 = clampK(k0 * factor);
    if (k1 === k0) return;
    const t = zoomTarget({ x: tx, y: ty }, k0, k1, c);
    k = k1;
    tx = t.x;
    ty = t.y;
    applyTransform();
  };

  /**
   * The selection rectangle for a rect drag (press → current, client
   * pixels) — **the same rule as the plot rect** (2026-12-13 raw-rect
   * rule): the overlay always shows the raw rect from the press corner
   * to the pointer (no aspect lock, no dimension clamping — all four
   * drag directions). A degenerate offset (one dimension 0) → `null`
   * (the release zooms nothing).
   */
  const rectFromDrag = (
    a: Point,
    b: Point
  ): { x: number; y: number; width: number; height: number } | null => {
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    if (!(w > 0) || !(h > 0)) return null; // degenerate → no zoom
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: w, height: h };
  };

  const ensureSelectionEl = (): SVGRectElement => {
    if (selectionEl === null) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('data-result-selection', '');
      rect.setAttribute('fill', 'rgba(236,229,218,0.08)');
      rect.setAttribute('stroke', '#ECE5DA');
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

  const endPan = (): void => {
    panning = false;
    pointers.clear();
    downClient.clear();
    panArmed.clear();
    lastClient = null;
    pinchState = null;
    svg.classList.remove('panning');
  };

  /** The first two active pointers (insertion order) = the pinch pair. */
  const pinchPair = (): [Point, Point] | null => {
    const it = pointers.keys();
    const first = it.next();
    const second = it.next();
    if (first.done || second.done) return null;
    const a = pointers.get(first.value);
    const b = pointers.get(second.value);
    if (a === undefined || b === undefined) return null;
    return [a, b];
  };

  /** Midpoint + distance (client pixels) of a pair; null on degenerate
   *  geometry (distance 0 / non-finite). */
  const pinchGeometry = (pair: [Point, Point]): { midPx: Point; dist: number } | null => {
    const [a, b] = pair;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist <= 0 || !Number.isFinite(dist)) return null;
    return { midPx: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist };
  };

  const setPointerCaptureFinger = (pointerId: number): void => {
    if (typeof svg.setPointerCapture !== 'function') return;
    try {
      svg.setPointerCapture(pointerId);
    } catch (_err) {
      // Capture refused → the gesture still runs without capture.
    }
  };

  const releasePointerCaptureFinger = (pointerId: number): void => {
    if (
      typeof svg.hasPointerCapture !== 'function' ||
      !svg.hasPointerCapture(pointerId) ||
      typeof svg.releasePointerCapture !== 'function'
    ) {
      return;
    }
    svg.releasePointerCapture(pointerId);
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button === 2) {
      // Right-click cancels a running drag (rect or pan/pinch): the
      // overlay is removed and the release does nothing.
      if (rectDrag !== null || panning) {
        rectDrag = null;
        removeSelectionEl();
        svg.classList.remove('rect-drag');
        endPan();
        // Task 56/57 interplay: the upcoming `contextmenu` event must
        // not open the context menu (right-click during a drag = cancel).
        rightClickCanceled = true;
      }
      return;
    }
    if (ev.button === 1) {
      // Middle-button drag = rect zoom (2026-12-13 gesture model);
      // `preventDefault` suppresses the browser auto-scroll.
      if (rectDrag !== null || panning) return;
      rectDrag = {
        pointerId: ev.pointerId,
        down: { x: ev.clientX, y: ev.clientY },
        armed: false,
      };
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    // Three+ pointers ignored — the first two remain the gesture.
    if (panning && pointers.size >= 2) return;
    if (pointers.has(ev.pointerId)) return;
    if (!panning) {
      // Task 55: no `panning` class on pointerdown — the grab cursor
      // appears only once the drag actually moved (≥ 1 px).
      panning = true;
      pinchState = null;
      lastClient = { x: ev.clientX, y: ev.clientY };
    }
    ev.preventDefault();
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    downClient.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2) {
      // Pinch reference: distance ratio starts at 1 ⇒ no jump on the
      // first move; a degenerate start is initialized at the move.
      const pair = pinchPair();
      const geo = pair !== null ? pinchGeometry(pair) : null;
      if (geo !== null) {
        pinchState = { prevMid: clientToViewBox(geo.midPx), dist: geo.dist, k };
      }
      // Both fingers capture immediately (2-pointer = unambiguous).
      for (const id of pointers.keys()) {
        panArmed.add(id);
        setPointerCaptureFinger(id);
      }
      // A pinch is a drag — grab cursor from the start (Task 55).
      svg.classList.add('panning');
      return;
    }
    // A single pointer does NOT capture yet — the pan (and capture)
    // starts at the first move beyond the threshold, so a plain click on
    // a target (net wire / FLAG) stays a click on that target.
  };

  const onPointerMove = (ev: PointerEvent): void => {
    if (rectDrag !== null && ev.pointerId === rectDrag.pointerId) {
      // Rect-zoom drag: overlay rectangle (viewBox units) following the
      // gesture-model rule; the `rect-drag` (crosshair) class lands on
      // the first ≥ 1 px move, the overlay arms at the 4 px threshold.
      const moved = Math.hypot(ev.clientX - rectDrag.down.x, ev.clientY - rectDrag.down.y);
      if (!rectDrag.armed) {
        if (moved >= DRAG_CURSOR_THRESHOLD_PX) {
          svg.classList.add('rect-drag');
        }
        if (moved < PAN_START_THRESHOLD_PX) return;
        rectDrag.armed = true;
        setPointerCaptureFinger(ev.pointerId);
        // The overlay is created below — only once the rectangle is
        // non-degenerate (a degenerate drag shows no overlay at all).
      }
      const raw = rectFromDrag(rectDrag.down, { x: ev.clientX, y: ev.clientY });
      if (raw === null) return; // degenerate → no overlay, no zoom
      const rect = ensureSelectionEl();
      const pa = clientToViewBox({ x: raw.x, y: raw.y });
      const pb = clientToViewBox({ x: raw.x + raw.width, y: raw.y + raw.height });
      rect.setAttribute('x', String(pa.x));
      rect.setAttribute('y', String(pa.y));
      rect.setAttribute('width', String(Math.abs(pb.x - pa.x)));
      rect.setAttribute('height', String(Math.abs(pb.y - pa.y)));
      return;
    }
    if (!panning || !pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size >= 2) {
      // Pinch: distance ratio → `k`, midpoint shift → 1:1 pan.
      const pair = pinchPair();
      const geo = pair !== null ? pinchGeometry(pair) : null;
      if (geo === null) return;
      const mid = clientToViewBox(geo.midPx);
      if (pinchState === null) {
        pinchState = { prevMid: mid, dist: geo.dist, k };
        return;
      }
      const k1 = clampK((pinchState.k * geo.dist) / pinchState.dist);
      const t = pinchStep({ x: tx, y: ty }, pinchState.k, pinchState.prevMid, mid, k1);
      k = k1;
      tx = t.x;
      ty = t.y;
      applyTransform();
      pinchState = { prevMid: mid, dist: geo.dist, k: k1 };
      return;
    }
    // One pointer: free pan — 1:1 with the mouse at every `k`.
    if (!panArmed.has(ev.pointerId)) {
      const down = downClient.get(ev.pointerId);
      if (down === undefined) return;
      const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
      // Task 55: grab cursor from the first ≥ 1 px move (a plain click
      // — press + release in place — never sets it).
      if (moved >= DRAG_CURSOR_THRESHOLD_PX) {
        svg.classList.add('panning');
      }
      if (moved < PAN_START_THRESHOLD_PX) return;
      panArmed.add(ev.pointerId);
      setPointerCaptureFinger(ev.pointerId);
    }
    if (lastClient === null) return;
    const ctm = svg.getScreenCTM();
    if (ctm === null) return;
    const d = panDelta(
      ev.clientX - lastClient.x,
      ev.clientY - lastClient.y,
      Math.hypot(ctm.a, ctm.c)
    );
    tx += d.x;
    ty += d.y;
    lastClient = { x: ev.clientX, y: ev.clientY };
    applyTransform();
  };

  const onPointerUp = (ev: PointerEvent): void => {
    if (rectDrag !== null && ev.pointerId === rectDrag.pointerId) {
      // Rect-zoom release (2026-12-13 raw-rect rule): the rect's
      // **center goes to the view center** — contain fit, then the rect
      // world-center maps onto the viewBox center.
      releasePointerCaptureFinger(ev.pointerId);
      const armed = rectDrag.armed;
      const down = rectDrag.down;
      rectDrag = null;
      removeSelectionEl();
      svg.classList.remove('rect-drag');
      // A press without a move (or a cancel) stays a click — no zoom.
      if (!armed || ev.type === 'pointercancel') return;
      const rect = rectFromDrag(down, { x: ev.clientX, y: ev.clientY });
      // Degenerate drag → no zoom (like a click).
      if (rect === null) return;
      // The rectangle is in client pixels → viewBox units (the same
      // conversion the overlay uses; `clientToViewBox` is the identity
      // without a CTM, so the math stays consistent without layout).
      const pa = clientToViewBox({ x: rect.x, y: rect.y });
      const pb = clientToViewBox({
        x: rect.x + rect.width,
        y: rect.y + rect.height,
      });
      const v = parseViewBox();
      // 2026-12-13 bugfix: the fit frame is the **visible** viewBox —
      // with `preserveAspectRatio="xMidYMid meet"` and a deviating
      // element aspect the element shows more than the set viewBox
      // (letterbox); fitting the raw viewBox zoomed for the wrong
      // frame (wrong aspect / jumpy zoom level). jsdom (0×0 rect) →
      // `visibleViewBox` falls back to `v` unchanged.
      // Clip-aware frame (defensive fallback): if the schematic svg is
      // ever TALLER than its `.result-schematic-area` wrapper (e.g. a
      // min-height overflow state), the frame is the clipped visible
      // band (wrapper ∩ svg rect), otherwise the rect world-center
      // would land in the hidden lower part (the zoom targeted the
      // wrong area). Unclipped → the plain visible viewBox (same
      // center as the viewBox center, as before).
      const box = svg.getBoundingClientRect();
      const wrapper = svg.parentElement;
      let vis: ViewBox;
      if (
        wrapper !== null &&
        wrapper.classList.contains('result-schematic-area')
      ) {
        const wb = wrapper.getBoundingClientRect();
        // Band = wrapper ∩ svg rect; `top` is the band's offset from
        // the svg's top edge (relative), `height` its extent.
        const bandTop = Math.max(wb.top, box.top);
        const bandBottom = Math.min(wb.top + wb.height, box.top + box.height);
        const top = bandTop - box.top;
        const height = Math.max(0, bandBottom - bandTop);
        vis = clippedVisibleViewBox(v, box.width, box.height, top, height);
      } else {
        vis = visibleViewBox(v, box.width, box.height);
      }
      const worldW = Math.abs(pb.x - pa.x) / k;
      const worldH = Math.abs(pb.y - pa.y) / k;
      if (!(worldW > 0) || !(worldH > 0)) return;
      // Uniform scale: the smaller factor keeps the whole rectangle
      // visible (contain fit).
      const k1 = clampK(Math.min(vis.w / worldW, vis.h / worldH));
      if (!Number.isFinite(k1) || !(k1 > 0)) return;
      // Centered: the rect world-center maps onto the frame center —
      // `t = frameCenter − k1·worldCenter` (unclipped: the visible
      // viewBox center = the viewBox center, identical to before).
      const wcx = ((pa.x - tx) / k + (pb.x - tx) / k) / 2;
      const wcy = ((pa.y - ty) / k + (pb.y - ty) / k) / 2;
      k = k1;
      tx = vis.x + vis.w / 2 - k1 * wcx;
      ty = vis.y + vis.h / 2 - k1 * wcy;
      applyTransform();
      return;
    }
    if (!panning || !pointers.has(ev.pointerId)) return;
    releasePointerCaptureFinger(ev.pointerId);
    pointers.delete(ev.pointerId);
    downClient.delete(ev.pointerId);
    panArmed.delete(ev.pointerId);
    if (pointers.size === 0) {
      endPan();
      return;
    }
    // 2 → 1: pinch ends; the surviving finger pans on seamlessly.
    pinchState = null;
    const survivor = pointers.values().next();
    if (!survivor.done) lastClient = survivor.value;
  };

  const onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    zoomAt(clientToViewBox({ x: ev.clientX, y: ev.clientY }), factor);
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerUp);
  svg.addEventListener('wheel', onWheel);

  // Task 54: the grid bounds depend on the element size (letterbox) —
  // re-compute on resize. `ResizeObserver` is absent in jsdom → guard.
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      applyGridRect();
    });
    resizeObserver.observe(svg);
  }

  return {
    detach: () => {
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerup', onPointerUp);
      svg.removeEventListener('pointercancel', onPointerUp);
      svg.removeEventListener('wheel', onWheel);
      svg.classList.remove('panning');
      svg.classList.remove('rect-drag');
      rectDrag = null;
      removeSelectionEl();
      if (resizeObserver !== null) resizeObserver.disconnect();
    },
    isDragging: () => rectDrag !== null || panning,
    rightClickCancel: () => {
      const value = rightClickCanceled;
      rightClickCanceled = false;
      return value;
    },
    resetView: () => {
      k = 1;
      tx = 0;
      ty = 0;
      applyTransform();
    },
  };
}