import { Component, Element, Method, Prop, Watch, h } from '@stencil/core';
import { Box, RenderConfig, contentBox, renderSchematic } from '../../../render/render';
import { AsySymbol, Schematic } from '../../../types/ast';
import {
  Point,
  ViewBox,
  centerContent,
  clampK,
  fitZoom,
  gridRect,
  panDelta,
  pinchStep,
  visibleViewBox,
  zoomTarget,
} from './viewport';

/**
 * Pan-start threshold (client pixels, Task 48; docs „Plot pane
 * (Task 48)"): a pointer drag becomes a pan (and captures the
 * pointer) only after the pointer moved at least this far from its
 * press position — a plain click (press + release in place) stays a
 * click on the target (e. g. a net wire), not a pan.
 */
const PAN_START_THRESHOLD_PX = 4;

/**
 * Drag-cursor threshold (client pixels, user follow-up 2026-12-13;
 * docs „Hover highlight + cursor rules"): the `panning` class (→ grab
 * cursor) lands on the **first ≥ 1 px move** — a plain click (press +
 * release in place) never changes the cursor. Mirrors
 * `result-pan-zoom.ts` (Task 55).
 */
const DRAG_CURSOR_THRESHOLD_PX = 1;

/**
 * `<ws-canvas>` (docs „Canvas component (Task 45)"): the drawing area —
 * SVG host + pan/zoom viewport + plan grid, extracted from
 * `<app-root>`. The component does **not** render autonomously:
 * `requestRender()` runs the pure `renderSchematic()` imperatively on its
 * own shadow SVG; the props `ast`/`renderConfig` trigger it via `@Watch`.
 *
 * Like the former viewer, no `@State`: a re-render would remove the
 * content rendered imperatively into the `<svg>` (Stencil only patches
 * declarative VNodes) — the viewport transform and the plan grid live in
 * plain fields + imperative DOM updates.
 */
@Component({
  tag: 'ws-canvas',
  styleUrl: 'ws-canvas.css',
  shadow: true,
})
export class WsCanvas {
  @Element() el!: HTMLElement;

  /**
   * The parsed schematic (`null` = empty host). Changing it triggers
   * `requestRender()` (synchronous `@Watch`); the consumer keeps the AST
   * as its source of truth and passes it here.
   */
  @Prop() ast: Schematic | null = null;

  /** Render configuration passed through to `renderSchematic()`
   *  (omitted = the `render.ts` default). Changing it re-renders. */
  @Prop() renderConfig?: RenderConfig;

  /**
   * Symbol resolution map for the renderer. A prop **without**
   * `@Watch` — a pure data channel: Stencil only exposes decorated
   * members on the host element (plain fields never reach the
   * instance), and without a watcher the assignment triggers no
   * render, so the consumer keeps a single render contract: set
   * `symbols` **before** assigning `ast` or calling `requestRender()`.
   */
  @Prop() symbols?: Map<string, AsySymbol>;

  private svgEl: SVGSVGElement | null = null;
  private viewportEl: SVGElement | null = null;
  /**
   * Plan grid `<rect>` (user request 2026-11-29): first children in the
   * viewport `<g>` (pattern + rect), so grid and plan carry the same
   * transform; bounds set by `applyTransform` via `gridRect`.
   */
  private gridRectEl: SVGRectElement | null = null;
  /** Content bounding box of the last render (`contentBox`) — `null`
   *  without a schematic (then 1:1/Fit center on the viewBox center). */
  private box: Box | null = null;
  private k = 1;
  private tx = 0;
  private ty = 0;
  private panning = false;
  /**
   * All active pointers (Task 21): `pointerId →` last position
   * (client pixels). Insertion order = touch order — the **first two**
   * form the pinch gesture (docs „Verhalten" → Pinch-Zoom); three or
   * more pointers have no effect on `k`/`t`.
   */
  private pointers = new Map<number, Point>();
  /**
   * Press position per pointer (Task 48): reference of the pan-start
   * threshold — the first move beyond `PAN_START_THRESHOLD_PX` starts
   * the pan with the **full** delta from here (no jump).
   */
  private downClient = new Map<number, Point>();
  /**
   * Pointers that crossed the threshold (armed, Task 48): only these
   * pan and capture; a press without a move (click) never captures,
   * so the click reaches its target.
   */
  private panArmed = new Set<number>();
  /** Position of the oldest active pointer (pan start reference, kept). */
  private lastClient: Point | null = null;
  /**
   * Pinch reference of the running 2-pointer gesture (Task 21):
   * midpoint (viewBox units), distance (client pixels) and `k`
   * of the last step — set on the 2nd finger down, updated on every
   * pinch step, `null` outside a pinch.
   */
  private pinchState: {
    prevMid: Point;
    dist: number;
    k: number;
  } | null = null;
  /**
   * Rect-zoom drag (follow-up 2026-12-13; docs „Behavior of
   * `<ws-canvas>`"): middle-button press → pointer, the **raw rect**
   * from the press corner to the pointer; `armed` lands at the 4 px
   * threshold (late capture), `null` outside a rect drag.
   */
  private rectDrag: { pointerId: number; down: Point; armed: boolean } | null =
    null;
  /** Dashed overlay rect of the running rect drag (`null` when idle). */
  private selectionEl: SVGRectElement | null = null;

  /**
   * The rendered viewport `<g>` (`null` before the first render). The
   * consumer appends its overlay layers into it (the viewer appends the
   * sim label/hit groups so both pan/zoom with the plan). `@Method()` —
   * getters cannot be host-exposed; `async` per the Stencil requirement
   * for external methods (docs „Canvas component (Task 45)").
   */
  @Method()
  async getViewportElement(): Promise<SVGElement | null> {
    return this.viewportEl;
  }

  @Watch('ast')
  onAstWatch(): void {
    this.requestRender();
  }

  @Watch('renderConfig')
  onRenderConfigWatch(): void {
    this.requestRender();
  }

  componentDidLoad(): void {
    const root = this.el.shadowRoot;
    if (root === null) return;
    const svg = root.querySelector('svg');
    this.svgEl = svg !== null ? (svg as SVGSVGElement) : null;
    // An `ast` assigned before the component loaded still renders:
    if (this.ast !== null) this.requestRender();
    // Grid bounds on window resize/rotation (moved with the component).
    window.addEventListener('resize', this.onWindowResize);
  }

  componentWillUnmount(): void {
    window.removeEventListener('resize', this.onWindowResize);
  }

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */

  /**
   * Render the current `ast` into the shadow SVG (`renderSchematic`,
   * pure) + plan grid + content box, then re-apply the current viewport
   * transform (the fresh viewport `<g>` starts untransformed). Called
   * from the `@Watch` handlers (synchronous on prop assignment — the body
   * runs without awaiting) and explicitly by the consumer (e.g.
   * symbol-map change without an AST change). Without an `ast` the host
   * is emptied. `@Method() async` so the host element exposes it (Stencil
   * only proxies decorated members; docs „Canvas component (Task 45)").
   */
  @Method()
  async requestRender(): Promise<void> {
    const svg = this.svgEl;
    if (svg === null) return;
    const ast = this.ast;
    if (ast === null) {
      svg.innerHTML = '';
      this.viewportEl = null;
      this.gridRectEl = null;
      this.box = null;
      // The rect-drag overlay (if any) was removed with the host.
      this.selectionEl = null;
      return;
    }
    // `renderSchematic()` empties the host — the overlay reference dies
    // with it (the drag re-creates it on the next move).
    this.selectionEl = null;
    this.viewportEl = renderSchematic(ast, svg, this.symbols, this.renderConfig);
    this.installPlanGrid();
    this.box = contentBox(ast);
    this.applyTransform();
  }

  /**
   * Window resize/rotation: the element size (and thus the visible
   * viewBox extent under `xMidYMid meet`) changes — the grid rect covers
   * the whole canvas area, so reset the world bounds (no re-render).
   */
  private onWindowResize = (): void => {
    this.applyGridRect();
  };

  /* ------------------------------------------------------------------ *
   * Viewport: public methods (@Method() — host-exposed, async per the
   * Stencil requirement; bodies run synchronously)
   * ------------------------------------------------------------------ */

  /** „Hinein zoomen": zoom in around the viewBox center (factor 1.25). */
  @Method()
  async zoomIn(): Promise<void> {
    this.zoomCenter(1.25);
  }

  /** „Heraus zoomen": zoom out around the viewBox center (factor 1/1.25). */
  @Method()
  async zoomOut(): Promise<void> {
    this.zoomCenter(1 / 1.25);
  }

  /** „1:1": reset to factor 1, content centered. */
  @Method()
  async resetView(): Promise<void> {
    this.resetAt(1);
  }

  /** „An Fenster anpassen": fit all content into the viewBox. */
  @Method()
  async fitView(): Promise<void> {
    const vb = this.parseViewBox();
    const b = this.box;
    const k =
      b !== null
        ? clampK(fitZoom(vb, { w: b.maxX - b.minX, h: b.maxY - b.minY }))
        : 1;
    this.resetAt(k);
  }

  /* ------------------------------------------------------------------ *
   * Viewport: math wiring (pure functions in `viewport.ts`)
   * ------------------------------------------------------------------ */

  /**
   * Zoom around an anchor `c` in viewBox coordinates; `k` is clamped
   * to 0.1…50. Invariant `(r−t)/k` across zoom steps — the cursor
   * point stays fixed (Task 17, `zoomTarget` in `viewport.ts`).
   */
  private zoomAt(c: Point, factor: number): void {
    const k0 = this.k;
    const k1 = clampK(k0 * factor);
    if (k1 === k0) return;
    const t = zoomTarget({ x: this.tx, y: this.ty }, k0, k1, c);
    this.setViewport(k1, t);
  }

  private zoomCenter(factor: number): void {
    const vb = this.parseViewBox();
    this.zoomAt({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }, factor);
  }

  /** Reset the view to factor `k`, content centered (`centerContent`). */
  private resetAt(k: number): void {
    const vb = this.parseViewBox();
    const vbCx = vb.x + vb.w / 2;
    const vbCy = vb.y + vb.h / 2;
    const b = this.box;
    const ccx = b !== null ? (b.minX + b.maxX) / 2 : 0;
    const ccy = b !== null ? (b.minY + b.maxY) / 2 : 0;
    this.setViewport(clampK(k), centerContent(vbCx, vbCy, clampK(k), ccx, ccy));
  }

  /**
   * Single write path for `k`/`t` + transform; fires `canvas-zoom`
   * (`detail: { k }`) when `k` actually changed (not at the clamp
   * boundary, not on pan-only steps).
   */
  private setViewport(k: number, t: Point): void {
    const k0 = this.k;
    this.k = k;
    this.tx = t.x;
    this.ty = t.y;
    this.applyTransform();
    if (k !== k0) {
      this.el.dispatchEvent(
        new CustomEvent('canvas-zoom', {
          bubbles: true,
          composed: true,
          detail: { k: this.k },
        })
      );
    }
  }

  private parseViewBox(): ViewBox {
    const raw = this.svgEl !== null ? this.svgEl.getAttribute('viewBox') : null;
    if (raw !== null) {
      const p = raw.split(/[\s,]+/).filter((t) => t !== '').map(Number);
      if (p.length === 4 && p.every((n) => Number.isFinite(n))) {
        return { x: p[0], y: p[1], w: p[2], h: p[3] };
      }
    }
    return { x: 0, y: 0, w: 100, h: 100 };
  }

  /** Client pixels → viewBox coordinates (before the viewport transform). */
  private clientToViewBox(p: Point): Point {
    const svg = this.svgEl;
    const ctm = svg !== null ? svg.getScreenCTM() : null;
    if (ctm === null) return p;
    const inv = ctm.inverse();
    return {
      x: inv.a * p.x + inv.c * p.y + inv.e,
      y: inv.b * p.x + inv.d * p.y + inv.f,
    };
  }

  private applyTransform(): void {
    if (this.viewportEl !== null) {
      this.viewportEl.setAttribute('transform', `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    }
    this.applyGridRect();
  }

  /**
   * Apply the plan-grid bounds (user request 2026-11-29; Task 30): the
   * grid `<rect>` covers the visible world region (visible
   * viewBox region minus `t`, divided by `k`) plus 25 % margin on
   * each side (`gridRect` in `viewport.ts`) — it lives inside the
   * viewport `<g>` and therefore moves automatically with the plan;
   * here only the world bounds are re-set. Without a grid (no
   * schematic loaded) this is a no-op.
   *
   * Task 30 (letterbox fix): The SVG renders with
   * `preserveAspectRatio="xMidYMid meet"` — if the element aspect
   * ratio deviates from the viewBox, the element shows more in the
   * longer dimension (letterbox). The visible region is therefore
   * computed from the client size of the SVG element
   * (`visibleViewBox`); fallback (element size 0×0 / non-finite,
   * e.g. jsdom without layout) = the set `viewBox` (old
   * behaviour). The grid thus covers the **entire** visible canvas
   * area at every aspect ratio.
   */
  private applyGridRect(): void {
    const grid = this.gridRectEl;
    if (grid === null) return;
    const svg = this.svgEl;
    let ew = 0;
    let eh = 0;
    if (svg !== null) {
      const box = svg.getBoundingClientRect();
      ew = box.width;
      eh = box.height;
    }
    const r = gridRect(visibleViewBox(this.parseViewBox(), ew, eh), { x: this.tx, y: this.ty }, this.k);
    grid.setAttribute('x', String(r.x));
    grid.setAttribute('y', String(r.y));
    grid.setAttribute('width', String(r.w));
    grid.setAttribute('height', String(r.h));
  }

  /**
   * Install the plan grid (user request 2026-11-29): SVG `<pattern>`
   * (50×50 world units — grid ~5× larger per user request —,
   * 1-px `non-scaling-stroke` line in very dark orange `#38220E`)
   * + a `<rect class="plan-grid">`
   * as the FIRST children of the viewport `<g>` — below all
   * plan elements, same pan/zoom transform as the plan
   * (docs „Hintergrund-Grid (2026-11-29)"). `renderSchematic()`
   * empties the host, so call this after EVERY render; theme value of
   * the component, not a RenderConfig value.
   */
  private installPlanGrid(): void {
    const vp = this.viewportEl;
    if (vp === null) return;
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');
    const pattern = document.createElementNS(ns, 'pattern');
    pattern.setAttribute('id', 'plan-grid');
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    // Grid ~5× larger per user request (2026-11-29): 50 world units.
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
    rect.setAttribute('fill', 'url(#plan-grid)');
    const first = vp.firstChild;
    if (first === null) {
      vp.appendChild(defs);
      vp.appendChild(rect);
    } else {
      vp.insertBefore(defs, first);
      vp.insertBefore(rect, first);
    }
    this.gridRectEl = rect;
  }

  /* ------------------------------------------------------------------ *
   * Pointer gestures: free pan + pinch (moved from the viewer, unchanged)
   * ------------------------------------------------------------------ */

  private endPan(): void {
    if (!this.panning) return;
    this.panning = false;
    this.pointers.clear();
    this.downClient.clear();
    this.panArmed.clear();
    this.lastClient = null;
    this.pinchState = null;
    const svg = this.svgEl;
    if (svg !== null) svg.classList.remove('panning');
    this.el.dispatchEvent(
      new CustomEvent('canvas-pan-end', { bubbles: true, composed: true })
    );
  }

  /**
   * The first two active pointers (insertion order) = the
   * pinch gesture (Task 21); `null` when fewer than two pointers
   * are active (then: free one-finger pan).
   */
  private pinchPair(): [Point, Point] | null {
    const it = this.pointers.keys();
    const first = it.next();
    const second = it.next();
    if (first.done || second.done) return null;
    const a = this.pointers.get(first.value);
    const b = this.pointers.get(second.value);
    if (a === undefined || b === undefined) return null;
    return [a, b];
  }

  /**
   * Midpoint + distance (in client pixels each) of a 2-pointer pair;
   * `null` on degenerate geometry (distance 0 or non-finite) —
   * then the pinch reference is set at the first non-degenerate move.
   */
  private pinchGeometry(pair: [Point, Point]): {
    midPx: Point;
    dist: number;
  } | null {
    const [a, b] = pair;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist <= 0 || !Number.isFinite(dist)) return null;
    return {
      midPx: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: dist,
    };
  }

  /** `setPointerCapture` per finger (Task 21); silent fallback. */
  private setPointerCaptureFinger(pointerId: number): void {
    const svg = this.svgEl;
    if (svg === null || typeof svg.setPointerCapture !== 'function') {
      return;
    }
    try {
      svg.setPointerCapture(pointerId);
    } catch (_err) {
      // Capture refused (e.g. pointer already gone) →
      // the gesture still runs without capture.
    }
  }

  /** Release a pointer capture if present (silent fallback). */
  private releasePointerCaptureFinger(pointerId: number): void {
    const svg = this.svgEl;
    if (
      svg === null ||
      typeof svg.hasPointerCapture !== 'function' ||
      !svg.hasPointerCapture(pointerId) ||
      typeof svg.releasePointerCapture !== 'function'
    ) {
      return;
    }
    svg.releasePointerCapture(pointerId);
  }

  /**
   * The selection rectangle for a rect drag (press → current, client
   * pixels) — the **2026-12-13 raw-rect rule** (same as the plot rect
   * and the result schematic): the overlay always shows the raw rect
   * from the press corner to the pointer (no aspect lock, no dimension
   * clamping — all four drag directions). A degenerate offset (one
   * dimension 0) → `null` (the release zooms nothing).
   */
  private rectFromDrag(
    a: Point,
    b: Point
  ): { x: number; y: number; width: number; height: number } | null {
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    if (!(w > 0) || !(h > 0)) return null; // degenerate → no zoom
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: w, height: h };
  }

  /** The dashed overlay rect of the running rect drag (created on first
   *  use, appended to the shadow `<svg>`); `null` without an `<svg>`. */
  private ensureSelectionEl(): SVGRectElement | null {
    const svg = this.svgEl;
    if (svg === null) return null;
    if (this.selectionEl === null) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('data-canvas-selection', '');
      rect.setAttribute('fill', 'rgba(236,229,218,0.08)');
      rect.setAttribute('stroke', '#ECE5DA');
      rect.setAttribute('stroke-dasharray', '4 3');
      rect.setAttribute('stroke-width', '1');
      svg.appendChild(rect);
      this.selectionEl = rect;
    }
    return this.selectionEl;
  }

  /** Remove the rect-drag overlay (idempotent). */
  private removeSelectionEl(): void {
    if (this.selectionEl !== null) {
      this.selectionEl.remove();
      this.selectionEl = null;
    }
  }

  /**
   * Rect-zoom release (2026-12-13 raw-rect rule): the rect's **center
   * goes to the view center** — contain fit against the **visible**
   * viewBox (`k1 = clampK(min(vis.w/worldW, vis.h/worldH))` with
   * `vis = visibleViewBox(vb, elementW, elementH)`; letterbox-aware,
   * 2026-12-13 bugfix — the whole rect stays visible), then the rect
   * world-center maps onto the viewBox center: `t = vbCenter −
   * k1·worldCenter`. Writes through `setViewport` (fires `canvas-zoom`).
   */
  private releaseRectZoom(a: Point, b: Point): void {
    const raw = this.rectFromDrag(a, b);
    if (raw === null) return; // degenerate → nothing to zoom
    const pa = this.clientToViewBox({ x: raw.x, y: raw.y });
    const pb = this.clientToViewBox({
      x: raw.x + raw.width,
      y: raw.y + raw.height,
    });
    const vb = this.parseViewBox();
    // 2026-12-13 bugfix: the fit frame is the **visible** viewBox —
    // with `preserveAspectRatio="xMidYMid meet"` and a deviating
    // element aspect the element shows more than the set viewBox
    // (letterbox); fitting the raw viewBox zoomed for the wrong frame
    // (wrong aspect / jumpy zoom level). jsdom (0×0 rect) →
    // `visibleViewBox` falls back to `vb` unchanged.
    const el = this.svgEl;
    if (el === null) return;
    const box = el.getBoundingClientRect();
    const vis = visibleViewBox(vb, box.width, box.height);
    const worldW = Math.abs(pb.x - pa.x) / this.k;
    const worldH = Math.abs(pb.y - pa.y) / this.k;
    if (!(worldW > 0) || !(worldH > 0)) return;
    const k1 = clampK(Math.min(vis.w / worldW, vis.h / worldH));
    if (!Number.isFinite(k1) || !(k1 > 0)) return;
    // World corners of the rect (undo the current transform), then the
    // centered mapping.
    const wcx = ((pa.x - this.tx) / this.k + (pb.x - this.tx) / this.k) / 2;
    const wcy = ((pa.y - this.ty) / this.k + (pb.y - this.ty) / this.k) / 2;
    this.setViewport(k1, {
      x: vb.x + vb.w / 2 - k1 * wcx,
      y: vb.y + vb.h / 2 - k1 * wcy,
    });
  }

  private onPointerDown = (ev: PointerEvent): void => {
    if (this.svgEl === null) return;
    if (ev.button === 2) {
      // Right-click cancels a running drag (rect or pan/pinch): the
      // overlay is removed and the release does nothing.
      if (this.rectDrag !== null || this.panning) {
        this.rectDrag = null;
        this.removeSelectionEl();
        this.svgEl.classList.remove('rect-drag');
        this.endPan();
      }
      return;
    }
    if (ev.button === 1) {
      // Middle-button drag = rect zoom (follow-up 2026-12-13);
      // `preventDefault` suppresses the browser auto-scroll.
      if (this.rectDrag !== null || this.panning) return;
      this.rectDrag = {
        pointerId: ev.pointerId,
        down: { x: ev.clientX, y: ev.clientY },
        armed: false,
      };
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    // The rect drag owns its pointer — a left-button press during it is
    // ignored (no pan on top of a running rect zoom).
    if (this.rectDrag !== null) return;
    // Docs „Verhalten" → pinch zoom (Task 21): three+ pointers ignored —
    // the first two remain the gesture.
    if (this.panning && this.pointers.size >= 2) return;
    if (this.pointers.has(ev.pointerId)) return;
    if (!this.panning) {
      // Gesture start (Task 19): free drag pan with the primary button,
      // Space key dropped; 2nd finger begins the pinch (Task 21).
      // Cursor rules (follow-up 2026-12-13): NO class on pointerdown —
      // a plain click must never change the cursor; the `panning` class
      // (grab) lands on the first ≥ 1 px move (`onPointerMove`) or
      // immediately with the 2nd pinch finger.
      this.panning = true;
      this.pinchState = null;
      this.lastClient = { x: ev.clientX, y: ev.clientY };
    }
    ev.preventDefault();
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    this.downClient.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) {
      // Pinch reference (Task 21): the distance ratio starts at 1
      // ⇒ no jump on the first move; degenerate start (distance 0)
      // is initialized at the move (`pinchState === null`).
      const pair = this.pinchPair();
      const geo = pair !== null ? this.pinchGeometry(pair) : null;
      if (geo !== null) {
        this.pinchState = {
          prevMid: this.clientToViewBox(geo.midPx),
          dist: geo.dist,
          k: this.k,
        };
      }
      // Task 48: both fingers of a pinch capture immediately — the
      // 2-pointer gesture is unambiguous (no click candidate).
      for (const id of this.pointers.keys()) {
        this.panArmed.add(id);
        this.setPointerCaptureFinger(id);
      }
      // Follow-up 2026-12-13: a pinch is a drag — grab cursor from the
      // start (mirrors `result-pan-zoom.ts`, Task 55).
      this.svgEl.classList.add('panning');
      return;
    }
    // Task 48: a single pointer does NOT capture yet — the pan (and
    // the capture) starts at the first move beyond
    // `PAN_START_THRESHOLD_PX` (`onPointerMove`), so a plain click on
    // a target (e. g. a net wire) stays a click on that target.
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (this.rectDrag !== null && ev.pointerId === this.rectDrag.pointerId) {
      const svg = this.svgEl;
      if (svg === null) return;
      // Rect-zoom drag: overlay rectangle (viewBox units) — the **raw
      // rect** from the press corner to the pointer (2026-12-13
      // raw-rect rule); the `rect-drag` (crosshair) class lands on the
      // first ≥ 1 px move, the overlay arms at the 4 px threshold
      // (late capture — a plain middle click stays a click).
      const moved = Math.hypot(
        ev.clientX - this.rectDrag.down.x,
        ev.clientY - this.rectDrag.down.y
      );
      if (!this.rectDrag.armed) {
        if (moved >= DRAG_CURSOR_THRESHOLD_PX) {
          svg.classList.add('rect-drag');
        }
        if (moved < PAN_START_THRESHOLD_PX) return;
        this.rectDrag.armed = true;
        this.setPointerCaptureFinger(ev.pointerId);
        // The overlay is created below — only once the rectangle is
        // non-degenerate (a degenerate drag shows no overlay at all).
      }
      const raw = this.rectFromDrag(this.rectDrag.down, {
        x: ev.clientX,
        y: ev.clientY,
      });
      if (raw === null) return; // degenerate → no overlay, no zoom
      const rect = this.ensureSelectionEl();
      if (rect === null) return;
      const pa = this.clientToViewBox({ x: raw.x, y: raw.y });
      const pb = this.clientToViewBox({
        x: raw.x + raw.width,
        y: raw.y + raw.height,
      });
      rect.setAttribute('x', String(pa.x));
      rect.setAttribute('y', String(pa.y));
      rect.setAttribute('width', String(Math.abs(pb.x - pa.x)));
      rect.setAttribute('height', String(Math.abs(pb.y - pa.y)));
      return;
    }
    if (!this.panning || this.svgEl === null) return;
    if (!this.pointers.has(ev.pointerId)) return;
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size >= 2) {
      // Pinch (Task 21): distance ratio → `k`, midpoint
      // displacement → 1:1 pan; `pinchStep` (viewport.ts) composes
      // both with the anchor at the midpoint.
      const pair = this.pinchPair();
      const geo = pair !== null ? this.pinchGeometry(pair) : null;
      if (geo === null) return;
      const mid = this.clientToViewBox(geo.midPx);
      if (this.pinchState === null) {
        // Reference missing (degenerate start-down) → set it here.
        this.pinchState = { prevMid: mid, dist: geo.dist, k: this.k };
        return;
      }
      const k1 = clampK((this.pinchState.k * geo.dist) / this.pinchState.dist);
      const t = pinchStep(
        { x: this.tx, y: this.ty },
        this.pinchState.k,
        this.pinchState.prevMid,
        mid,
        k1
      );
      this.setViewport(k1, t);
      this.pinchState = { prevMid: mid, dist: geo.dist, k: k1 };
      return;
    }
    // One pointer: free pan (Task 19) — 1:1 with the mouse at EVERY
    // zoom factor (Task 17): the transform lives on the
    // `<g class="viewport">`, so the CTM of the SVG root is purely
    // (only viewBox→screen). Δt in viewBox units = Δclient / S,
    // independent of k (`panDelta` in `viewport.ts`).
    // Task 48: pan-start threshold — below `PAN_START_THRESHOLD_PX`
    // the pointer stays a click candidate (no pan, no capture); the
    // first move at/above the threshold arms + captures the pointer
    // and pans with the full delta from the press position (`lastClient`
    // still holds the press position → no jump).
    if (!this.panArmed.has(ev.pointerId)) {
      const down = this.downClient.get(ev.pointerId);
      if (down === undefined) return;
      const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
      // Follow-up 2026-12-13 (mirrors `result-pan-zoom.ts`, Task 55):
      // grab cursor from the first ≥ 1 px move — a plain click never
      // sets it. The pan itself still arms at the 4 px threshold below.
      if (moved >= DRAG_CURSOR_THRESHOLD_PX) {
        this.svgEl.classList.add('panning');
      }
      if (moved < PAN_START_THRESHOLD_PX) return;
      this.panArmed.add(ev.pointerId);
      this.setPointerCaptureFinger(ev.pointerId);
    }
    if (this.lastClient === null) return;
    const ctm = this.svgEl.getScreenCTM();
    if (ctm === null) return;
    const d = panDelta(
      ev.clientX - this.lastClient.x,
      ev.clientY - this.lastClient.y,
      Math.hypot(ctm.a, ctm.c)
    );
    this.tx += d.x;
    this.ty += d.y;
    this.lastClient = { x: ev.clientX, y: ev.clientY };
    this.applyTransform();
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (this.rectDrag !== null && ev.pointerId === this.rectDrag.pointerId) {
      // Rect-zoom release: overlay gone; an armed drag centers the rect
      // (contain fit + rect world-center → viewBox center).
      const armed = this.rectDrag.armed;
      const down = this.rectDrag.down;
      this.rectDrag = null;
      this.removeSelectionEl();
      const svg = this.svgEl;
      if (svg !== null) svg.classList.remove('rect-drag');
      this.releasePointerCaptureFinger(ev.pointerId);
      // A press without a move (or a cancel) stays a click — no zoom.
      if (!armed || ev.type === 'pointercancel') return;
      this.releaseRectZoom(down, { x: ev.clientX, y: ev.clientY });
      return;
    }
    if (!this.panning || !this.pointers.has(ev.pointerId)) return;
    this.releasePointerCaptureFinger(ev.pointerId);
    this.pointers.delete(ev.pointerId);
    this.downClient.delete(ev.pointerId);
    this.panArmed.delete(ev.pointerId);
    if (this.pointers.size === 0) {
      // All fingers up: the gesture ends completely (contract of Tasks 17/19).
      this.endPan();
      return;
    }
    // 2 → 1: pinch ends; the surviving finger pans on **seamlessly**
    // (docs „Verhalten" → pinch zoom): new pan start = the current
    // position of its pointer, no jumps.
    this.pinchState = null;
    const survivor = this.pointers.values().next();
    if (!survivor.done) {
      this.lastClient = survivor.value;
    }
  };

  /** `pointercancel`: same semantics as `pointerup` (Task 21). */
  private onPointerCancel = (ev: PointerEvent): void => {
    this.onPointerUp(ev);
  };

  private onWheel = (ev: WheelEvent): void => {
    if (this.svgEl === null) return;
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.25 : 1 / 1.25;
    this.zoomAt(this.clientToViewBox({ x: ev.clientX, y: ev.clientY }), factor);
  };

  render(): unknown {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 100 100"
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={this.onPointerDown}
        onPointerMove={this.onPointerMove}
        onPointerUp={this.onPointerUp}
        onPointerCancel={this.onPointerCancel}
        onWheel={this.onWheel}
      ></svg>
    );
  }
}