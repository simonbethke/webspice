import { Component, Element, Method, Prop, Watch, h } from '@stencil/core';
import { Box, RenderConfig, contentBox, renderSchematic } from '../../../render/render';
import { AsySymbol, Schematic } from '../../../types/ast';
import { attachedWireEnds, rerouteWirePoints } from '../../../edit/symbol-move';
import { ContextMenuItem } from '../ws-context-menu/ws-context-menu';

/**
 * `<ws-context-menu>` host — the Stencil methods `<ws-canvas>` uses
 * (docs „Context menu component (Task 56)"); the menu fires
 * `context-select` `{ id }` (the action lives with the consumer).
 */
type ContextMenuEl = HTMLElement & {
  openAt(x: number, y: number, items: ContextMenuItem[]): Promise<void>;
  close(): Promise<void>;
};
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
 * Parse a `<polyline>` `points` attribute (`"x,y x,y …"`) into points;
 * malformed/non-finite pairs are skipped (Task 59 drag snapshot — the
 * wire geometry is read back from the DOM, not the AST).
 */
function parsePointsAttr(
  raw: string | null
): Array<{ x: number; y: number }> {
  if (raw === null) return [];
  const pts: Array<{ x: number; y: number }> = [];
  // Pairwise scan over whitespace/comma-separated numbers.
  const nums = raw.split(/[\s,]+/).filter((t) => t !== '').map(Number);
  for (let i = 0; i + 1 < nums.length; i += 2) {
    if (Number.isFinite(nums[i]) && Number.isFinite(nums[i + 1])) {
      pts.push({ x: nums[i], y: nums[i + 1] });
    }
  }
  return pts;
}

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

  /**
   * Context menu entries (2026-12-13 user request; docs „Canvas
   * component (Task 45)" → „Context menu"). A prop **without** `@Watch`
   * — a plain data channel like `symbols`: the consumer sets the
   * resolved items once (the component has no i18n) and the right-click
   * menu opens with them.
   */
  @Prop() contextItems?: ContextMenuItem[];

  /**
   * Directive context entries (Task 58, docs „Simulation Command
   * Dialog (Task 58)"): a callback **per directive** — the component
   * hit-tests `closest('[data-directive]')` on `contextmenu` and asks
   * the consumer for the entries of the hit directive (argument = the
   * `data-directive-index` attribute). A hit merges the callback's
   * entries after `contextItems`; a miss keeps the menu unchanged.
   * Plain data channel like `contextItems` (no `@Watch`, no i18n, no
   * logic in the component). On a directive hit the `context-select`
   * is re-fired from the host with `{ id, directiveIndex }` (the
   * original menu event is stopped there — the menu only knows the id).
   */
  @Prop() directiveContextItems?: (directiveIndex: number) => ContextMenuItem[];

  private svgEl: SVGSVGElement | null = null;
  /** The hosted `<ws-context-menu>` (created in `componentDidLoad`). */
  private menuEl: ContextMenuEl | null = null;
  /** One-shot flag: a right-button press just canceled a running drag
   *  (rect or pan) — the `contextmenu` that follows skips the menu
   *  (mirrors `result-pan-zoom.ts` / `<ws-result-panel>`). */
  private rightClickCanceled = false;
  /** Task 58: `data-directive-index` of the directive under the last
   *  `contextmenu` (`null` = no directive hit) — enriches the
   *  `context-select` re-fire (the menu itself only knows the id). */
  private directiveIndex: number | null = null;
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
  /**
   * Symbol drag (Task 59, docs „Symbol drag (Task 59)"): a left-button
   * press inside the bbox of an **already selected** symbol starts a
   * candidate — the first move ≥ `PAN_START_THRESHOLD_PX` arms the drag
   * (capture + `symbol-drag` cursor) and applies the cumulative world
   * delta to the DOM (symbol `<g>` transforms + the attached wire
   * `<polyline>`s rerouted orthogonally, points snapshotted at drag
   * start); the AST is untouched until the armed release fires
   * `symbol-drag-end`. `null` outside a symbol drag.
   */
  private symbolDrag: {
    pointerId: number;
    down: Point;
    indices: number[];
    symEls: Array<{ el: SVGElement; base: string }>;
    /** Per attached wire: original points + which ends are attached. */
    wireSnap: Array<{
      el: SVGElement;
      end1: boolean;
      end2: boolean;
      pts: Array<{ x: number; y: number }>;
    }>;
    delta: { dx: number; dy: number };
    armed: boolean;
  } | null = null;
  /**
   * Sticky selection (follow-up 2026-12-13, docs „Symbol drag
   * (Task 59)"): the `data-sym-index`es of the symbols dragged in the
   * last commit — the next `requestRender()` restores the selection on
   * the fresh elements (the general „re-render clears the selection"
   * contract stays for every other re-render). `null` when nothing is
   * pending.
   */
  private stickySymIdx: number[] | null = null;
  /**
   * Rubber-band selection (user request 2026-12-13, docs „Object
   * selection"): a Ctrl/Cmd + left press draws a selection rectangle
   * instead of panning — it wins over the symbol drag (user decision).
   * The first ≥ 4 px move arms it (overlay + the intersected `[data-sel]`
   * elements join the selection glow live — ADDITIVE: the glow set is
   * the union of the current selection and the intersected elements,
   * touching counts); the release keeps that union as the selection.
   * Below the threshold the press stays the Ctrl+click toggle. `null`
   * outside a rubber band.
   */
  private selDrag: {
    pointerId: number;
    down: Point;
    activated: boolean;
    previewEls: SVGElement[];
  } | null = null;
  /** Dashed overlay rect of the running rect drag (`null` when idle). */
  private selectionEl: SVGRectElement | null = null;
  /**
   * Selected elements (object selection, 2026-12-13 user request): the
   * `[data-sel]` DOM elements themselves (no id mapping needed — the
   * selection is cleared on every re-render, the elements are gone).
   */
  private selectedEls: SVGElement[] = [];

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
    // Context menu (2026-12-13 user request): the menu host is created
    // imperatively into the shadow root (plot pattern — a declarative
    // child would be recreated by re-renders, losing the open menu).
    if (this.svgEl !== null) {
      this.svgEl.addEventListener('contextmenu', this.onContextMenu);
    }
    const menu = document.createElement('ws-context-menu') as ContextMenuEl;
    menu.addEventListener('context-select', this.onContextSelect);
    root.append(menu);
    this.menuEl = menu;
  }

  componentWillUnmount(): void {
    window.removeEventListener('resize', this.onWindowResize);
    this.svgEl?.removeEventListener('contextmenu', this.onContextMenu);
    this.menuEl?.removeEventListener('context-select', this.onContextSelect);
    this.menuEl?.remove();
    this.menuEl = null;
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
    // Object selection (2026-12-13): a re-render replaces the elements —
    // the selection is cleared (event with an empty list, so the
    // consumer status updates).
    this.setSelection([]);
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
    // Sticky selection (follow-up 2026-12-13, docs „Symbol drag
    // (Task 59)"): a symbol-drag commit re-renders — the dragged
    // symbols stay selected (`sel-glow` + `canvas-selection` re-fired
    // via `setSelection`); every other re-render still clears.
    if (this.stickySymIdx !== null) {
      const sticky = this.stickySymIdx;
      this.stickySymIdx = null;
      const els: SVGElement[] = [];
      for (const idx of sticky) {
        const el = svg.querySelector(`[data-sym-index="${idx}"]`);
        if (el !== null) els.push(el as SVGElement);
      }
      if (els.length > 0) this.setSelection(els);
    }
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
   * Cancel the running rubber band (right-button press or
   * `pointercancel`): the overlay is removed; elements that only joined
   * the glow during the drag lose it again — the existing selection
   * keeps its glow, everything else stays untouched.
   */
  private cancelSelDrag(): void {
    const drag = this.selDrag;
    if (drag === null) return;
    this.selDrag = null;
    const svg = this.svgEl;
    if (svg !== null) svg.classList.remove('rect-drag');
    this.removeSelectionEl();
    for (const el of drag.previewEls) {
      if (!this.selectedEls.includes(el)) {
        el.classList.remove('sel-glow');
      }
    }
    drag.previewEls = [];
    this.releasePointerCaptureFinger(drag.pointerId);
  }

  /**
   * Live preview of the rubber band (user request 2026-12-13, additive
   * variant): the glow set is the **union** of the current selection and
   * every `[data-sel]` element whose world-space bbox **intersects**
   * the rect (`a`/`b` = the two corners in world coordinates, any
   * order) — touching counts (inclusive bounds, not full containment).
   * Intersected elements carry the real selection glow (`sel-glow`)
   * right away; elements that left the rect (and are not selected) lose
   * it again. Elements without a usable box (jsdom) are skipped. The
   * union is stored on the drag for the release.
   */
  private updateSelPreview(a: Point, b: Point): void {
    const svg = this.svgEl;
    const drag = this.selDrag;
    if (svg === null || drag === null) return;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    const next: SVGElement[] = [...this.selectedEls];
    for (const el of Array.from(svg.querySelectorAll('[data-sel]'))) {
      const e = el as SVGElement;
      const box = this.worldBBox(e);
      const hit =
        box !== null &&
        box.minX <= maxX &&
        box.maxX >= minX &&
        box.minY <= maxY &&
        box.maxY >= minY;
      if (hit && !next.includes(e)) next.push(e);
    }
    // Apply the union: newcomers get the glow, leavers lose it (already
    // selected elements keep theirs).
    for (const e of drag.previewEls) {
      if (!next.includes(e)) e.classList.remove('sel-glow');
    }
    for (const e of next) e.classList.add('sel-glow');
    drag.previewEls = next;
  }

  /* ------------------------------------------------------------------ *
   * Object selection (2026-12-13 user request; docs „Canvas component
   * (Task 45)" → „Object selection")
   * ------------------------------------------------------------------ */

  /**
   * A pointer release that never armed a pan (below the 4 px threshold,
   * Task 48) is a click on the target. Hit-testing is **geometric**, not
   * paint-based: the click point (world coordinates) is tested against
   * the world-space bounding box of every `[data-sel]` element and the
   * smallest-area containing box wins — so the entire rectangle around a
   * symbol is clickable, not only its thin strokes. Ctrl/Meta+click
   * toggles the element in the selection; a click outside every box
   * clears it.
   */
  private handleSelectionClick(ev: PointerEvent): void {
    const world = this.clientToWorld({ x: ev.clientX, y: ev.clientY });
    const target = this.selectionHitAt(world);
    if (target === null) {
      this.setSelection([]);
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const idx = this.selectedEls.indexOf(target);
      const next =
        idx >= 0
          ? this.selectedEls.filter((e) => e !== target)
          : [...this.selectedEls, target];
      this.setSelection(next);
      return;
    }
    this.setSelection([target]);
  }

  /* ------------------------------------------------------------------ *
   * Symbol drag (Task 59, docs „Symbol drag (Task 59)")
   * ------------------------------------------------------------------ */

  /**
   * Geometric hit test (shared with the selection click, 2026-12-13
   * follow-up): the **smallest-area** world-space `[data-sel]` bbox
   * containing `world` — so the whole symbol rectangle is pressable,
   * not only its thin strokes. `null` when the point is outside every
   * box (or no usable box, e.g. jsdom).
   */
  private selectionHitAt(world: Point): SVGElement | null {
    const svg = this.svgEl;
    let target: SVGElement | null = null;
    let bestArea = Infinity;
    if (svg === null) return null;
    for (const el of Array.from(svg.querySelectorAll('[data-sel]'))) {
      const b = this.worldBBox(el as SVGElement);
      if (b === null) continue;
      if (
        world.x < b.minX ||
        world.x > b.maxX ||
        world.y < b.minY ||
        world.y > b.maxY
      ) {
        continue;
      }
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      if (area < bestArea) {
        bestArea = area;
        target = el as SVGElement;
      }
    }
    return target;
  }

  /**
   * Start the symbol-drag candidate: snapshot of every selected symbol
   * `<g>` (its base transform + `data-sym-index`) and of every attached
   * wire `<polyline>` (original `points` — the attachment is computed at
   * the **old** pin positions via `attachedWireEnds`, grouped per wire).
   * No DOM change yet — the drag arms at the 4 px threshold
   * (`onPointerMove`).
   */
  private startSymbolDrag(pointerId: number, down: Point): void {
    const ast = this.ast;
    const svg = this.svgEl;
    if (ast === null || svg === null) return;
    const symEls: Array<{ el: SVGElement; base: string }> = [];
    const indices: number[] = [];
    for (const el of this.selectedEls) {
      const idxAttr = el.getAttribute('data-sym-index');
      if (idxAttr === null) continue;
      const idx = Number(idxAttr);
      if (!Number.isInteger(idx)) continue;
      indices.push(idx);
      symEls.push({ el, base: el.getAttribute('transform') ?? '' });
    }
    if (symEls.length === 0) return;
    // Group the attached ends per wire (one entry per affected wire).
    const byWire = new Map<number, { end1: boolean; end2: boolean }>();
    for (const { wireIndex, end } of attachedWireEnds(ast, this.symbols, indices)) {
      const rec = byWire.get(wireIndex) ?? { end1: false, end2: false };
      if (end === 1) rec.end1 = true;
      else rec.end2 = true;
      byWire.set(wireIndex, rec);
    }
    const wireSnap: Array<{
      el: SVGElement;
      end1: boolean;
      end2: boolean;
      pts: Array<{ x: number; y: number }>;
    }> = [];
    for (const [wireIndex, rec] of byWire) {
      const el = svg.querySelector(`[data-wire-index="${wireIndex}"]`);
      if (el === null) continue;
      wireSnap.push({
        el: el as SVGElement,
        end1: rec.end1,
        end2: rec.end2,
        pts: parsePointsAttr(el.getAttribute('points')),
      });
    }
    this.symbolDrag = {
      pointerId,
      down,
      indices,
      symEls,
      wireSnap,
      delta: { dx: 0, dy: 0 },
      armed: false,
    };
  }

  /**
   * Apply the cumulative world delta (press → current pointer, via
   * `clientToWorld`) directly to the DOM: the symbol `<g>` transforms
   * get `translate(dx dy)` prepended, the attached wire `<polyline>`s
   * reroute **orthogonally** (`rerouteWirePoints`, the same rule the
   * commit applies to the AST — a wire with both ends attached
   * translates rigidly), and the selection rect refreshes. The AST
   * stays untouched until the armed release (`symbol-drag-end`).
   */
  private applySymbolDrag(clientX: number, clientY: number): void {
    const d = this.symbolDrag;
    if (d === null) return;
    const a = this.clientToWorld(d.down);
    const b = this.clientToWorld({ x: clientX, y: clientY });
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    d.delta = { dx, dy };
    for (const { el, base } of d.symEls) {
      el.setAttribute('transform', `translate(${dx} ${dy}) ${base}`);
    }
    for (const w of d.wireSnap) {
      let pts: Array<{ x: number; y: number }>;
      if (w.end1 && w.end2) {
        // Rigid translation (shape unchanged).
        pts = w.pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      } else {
        pts = rerouteWirePoints(w.pts, w.end1 ? 1 : 2, dx, dy);
      }
      w.el.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
    }
  }

  /**
   * Cancel a running symbol drag (right-button press or pointercancel):
   * the symbol transforms and the wire `<polyline>` points are restored
   * from the drag-start snapshot. No event — the consumer's AST was
   * never touched.
   */
  private cancelSymbolDrag(): void {
    const d = this.symbolDrag;
    if (d === null) return;
    for (const { el, base } of d.symEls) {
      el.setAttribute('transform', base);
    }
    for (const w of d.wireSnap) {
      w.el.setAttribute(
        'points',
        w.pts.map((p) => `${p.x},${p.y}`).join(' ')
      );
    }
    this.symbolDrag = null;
  }

  /**
   * Client pixels → world coordinates: `clientToViewBox()` (root viewBox
   * coords) minus the viewport transform (`world = (root − t)/k`).
   */
  private clientToWorld(p: Point): Point {
    const v = this.clientToViewBox(p);
    return { x: (v.x - this.tx) / this.k, y: (v.y - this.ty) / this.k };
  }

  /**
   * World-space bounding box of an element. `getBoundingClientRect()`
   * returns client pixels and **includes the element's own `transform`
   * and the viewport transform** (unlike `getBBox()`, whose local box
   * excludes them — that bug placed the selection rect near the
   * origin); the corners are mapped back through `clientToViewBox()`
   * and `world = (root − t)/k`. Non-finite or degenerate (zero-size,
   * e.g. jsdom/mock-doc) boxes are `null`.
   */
  private worldBBox(el: SVGElement): Box | null {
    const r = el.getBoundingClientRect();
    if (
      !Number.isFinite(r.left) ||
      !Number.isFinite(r.top) ||
      !Number.isFinite(r.right) ||
      !Number.isFinite(r.bottom)
    ) {
      return null;
    }
    const a = this.clientToViewBox({ x: r.left, y: r.top });
    const b = this.clientToViewBox({ x: r.right, y: r.bottom });
    const minX = Math.min(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxX = Math.max(a.x, b.x);
    const maxY = Math.max(a.y, b.y);
    if (!(maxX > minX) || !(maxY > minY)) return null; // degenerate
    return {
      minX: (minX - this.tx) / this.k,
      minY: (minY - this.ty) / this.k,
      maxX: (maxX - this.tx) / this.k,
      maxY: (maxY - this.ty) / this.k,
    };
  }

  /**
   * Single write path for the selection: swaps the `sel-glow` class and
   * fires `canvas-selection` (`detail: { labels }`). An unchanged
   * selection is a no-op (no event).
   */
  private setSelection(next: SVGElement[]): void {
    const prev = this.selectedEls;
    if (prev.length === next.length && prev.every((e, i) => e === next[i])) {
      return;
    }
    for (const e of prev) e.classList.remove('sel-glow');
    this.selectedEls = next;
    for (const e of next) e.classList.add('sel-glow');
    const labels = next.map((e) => e.getAttribute('data-sel-label') ?? '');
    this.el.dispatchEvent(
      new CustomEvent('canvas-selection', {
        bubbles: true,
        composed: true,
        detail: { labels },
      })
    );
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
      // Right-click cancels a running drag (rect, pan/pinch, symbol
      // drag or rubber band): the overlay is removed, a symbol drag
      // restores its snapshot, the rubber band drops its preview, and
      // the release does nothing. The one-shot
      // flag suppresses the `contextmenu` that follows the canceling
      // press (no menu on a drag cancel).
      if (
        this.rectDrag !== null ||
        this.panning ||
        this.symbolDrag !== null ||
        this.selDrag !== null
      ) {
        this.rectDrag = null;
        this.removeSelectionEl();
        this.svgEl.classList.remove('rect-drag');
        this.svgEl.classList.remove('symbol-drag');
        this.cancelSymbolDrag();
        this.cancelSelDrag();
        this.endPan();
        this.rightClickCanceled = true;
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
    // Task 59: a symbol drag owns its pointer too.
    if (this.symbolDrag !== null) return;
    // Docs „Verhalten" → pinch zoom (Task 21): three+ pointers ignored —
    // the first two remain the gesture.
    if (this.panning && this.pointers.size >= 2) return;
    if (this.pointers.has(ev.pointerId)) return;
    // Rubber-band selection (user request 2026-12-13): Ctrl/Cmd + left
    // press draws a selection rectangle instead of panning — and wins
    // over the symbol drag (user decision 2026-12-13). The pointer
    // tracks a candidate until the 4 px move arms it; below the
    // threshold the release stays the Ctrl+click toggle.
    if (ev.ctrlKey || ev.metaKey) {
      this.selDrag = {
        pointerId: ev.pointerId,
        down: { x: ev.clientX, y: ev.clientY },
        activated: false,
        previewEls: [],
      };
      ev.preventDefault();
      return;
    }
    // Task 59 (docs „Symbol drag (Task 59)"): a left-button press
    // **inside the geometric bbox** of an **already selected** symbol
    // (`data-sel="symbol"`, `sel-glow`) starts a symbol-drag candidate —
    // the press then either drags the symbol or pans the plan, never
    // both. The hit test is the selection click's (smallest containing
    // box), so a press in the symbol's empty middle drags it too
    // (2026-12-13 follow-up: the old `closest()`-on-target test only
    // fired on the strokes and panned everywhere else). A press+release
    // below the threshold stays a plain selection click (`onPointerUp`).
    if (!this.panning) {
      const hit = this.selectionHitAt(
        this.clientToWorld({ x: ev.clientX, y: ev.clientY })
      );
      if (
        hit !== null &&
        hit.getAttribute('data-sel') === 'symbol' &&
        this.selectedEls.includes(hit)
      ) {
        this.startSymbolDrag(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        ev.preventDefault();
        return;
      }
    }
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
    // Rubber-band selection (user request 2026-12-13): the Ctrl/Cmd +
    // left press owns its pointer — raw rect (press corner → pointer)
    // on the `[data-canvas-selection]` overlay, `rect-drag` cursor from
    // the first ≥ 1 px move, arms at the 4 px threshold; every armed
    // move live-highlights the intersected `[data-sel]` elements.
    if (this.selDrag !== null && ev.pointerId === this.selDrag.pointerId) {
      const svg = this.svgEl;
      if (svg === null) return;
      const moved = Math.hypot(
        ev.clientX - this.selDrag.down.x,
        ev.clientY - this.selDrag.down.y
      );
      if (!this.selDrag.activated) {
        if (moved >= DRAG_CURSOR_THRESHOLD_PX) {
          svg.classList.add('rect-drag');
        }
        if (moved < PAN_START_THRESHOLD_PX) return;
        this.selDrag.activated = true;
        this.setPointerCaptureFinger(ev.pointerId);
      }
      const raw = this.rectFromDrag(this.selDrag.down, {
        x: ev.clientX,
        y: ev.clientY,
      });
      if (raw === null) return; // degenerate → no overlay, no preview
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
      this.updateSelPreview(
        this.clientToWorld({ x: raw.x, y: raw.y }),
        this.clientToWorld({ x: raw.x + raw.width, y: raw.y + raw.height })
      );
      return;
    }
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
    // Task 59 (docs „Symbol drag (Task 59)"): the symbol drag owns its
    // pointer — no pan bookkeeping. The `symbol-drag` (move) cursor
    // lands on the first ≥ 1 px move, the drag arms at the 4 px
    // threshold (late capture — a plain click stays a selection click);
    // armed moves apply the cumulative world delta to the DOM.
    if (this.symbolDrag !== null && ev.pointerId === this.symbolDrag.pointerId) {
      const svg = this.svgEl;
      const moved = Math.hypot(
        ev.clientX - this.symbolDrag.down.x,
        ev.clientY - this.symbolDrag.down.y
      );
      if (!this.symbolDrag.armed) {
        if (svg !== null && moved >= DRAG_CURSOR_THRESHOLD_PX) {
          svg.classList.add('symbol-drag');
        }
        if (moved < PAN_START_THRESHOLD_PX) return;
        this.symbolDrag.armed = true;
        this.setPointerCaptureFinger(ev.pointerId);
      }
      this.applySymbolDrag(ev.clientX, ev.clientY);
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
    // Rubber-band release (user request 2026-12-13): the selection
    // becomes the live-previewed UNION (previous selection +
    // intersected elements, additive); a press below the threshold
    // stays the Ctrl+click toggle; a cancel removes the overlay +
    // preview glow (the selection is untouched).
    if (this.selDrag !== null && ev.pointerId === this.selDrag.pointerId) {
      const drag = this.selDrag;
      const svg = this.svgEl;
      if (svg !== null) svg.classList.remove('rect-drag');
      this.releasePointerCaptureFinger(ev.pointerId);
      if (ev.type !== 'pointerup') {
        this.cancelSelDrag();
        return;
      }
      this.selDrag = null;
      if (!drag.activated) {
        this.handleSelectionClick(ev);
        return;
      }
      this.removeSelectionEl();
      this.setSelection(drag.previewEls);
      return;
    }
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
    // Task 59: symbol-drag release — an armed drag commits (fires
    // `symbol-drag-end`, the consumer applies it to the AST); a
    // press below the threshold stays the selection click (the press
    // target was an already selected symbol, so the click re-selects
    // that element).
    if (this.symbolDrag !== null && ev.pointerId === this.symbolDrag.pointerId) {
      const drag = this.symbolDrag;
      const svg = this.svgEl;
      if (svg !== null) svg.classList.remove('symbol-drag');
      this.releasePointerCaptureFinger(ev.pointerId);
      if (ev.type !== 'pointerup') {
        // pointercancel: restore the snapshot (same as a right-click
        // cancel) — no event.
        this.cancelSymbolDrag();
        return;
      }
      this.symbolDrag = null;
      if (drag.armed) {
        // Sticky selection (follow-up 2026-12-13): the commit re-render
        // restores the selection on the fresh elements.
        this.stickySymIdx = drag.indices;
        this.el.dispatchEvent(
          new CustomEvent('symbol-drag-end', {
            bubbles: true,
            composed: true,
            detail: { indices: drag.indices, dx: drag.delta.dx, dy: drag.delta.dy },
          })
        );
      } else {
        // Below the threshold: a plain click on the (already selected)
        // symbol — the normal selection path re-selects it.
        this.handleSelectionClick(ev);
      }
      return;
    }
    if (!this.panning || !this.pointers.has(ev.pointerId)) return;
    // Object selection (2026-12-13): a release that never armed a pan
    // (below the 4 px threshold) is a click — pinch fingers arm
    // immediately, so they never reach this branch.
    if (!this.panArmed.has(ev.pointerId) && ev.type === 'pointerup') {
      this.handleSelectionClick(ev);
    }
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

  /** Right-click on the plan svg → the context menu (2026-12-13 user
   *  request). The default is suppressed here; a right-button press
   *  that just canceled a running drag skips the menu (one-shot flag,
   *  consumed on read — same interplay as `<ws-plot>`/`<ws-result-panel>`).
   *  Task 58: a `[data-directive]` hit adds the consumer's directive
   *  entries (callback per index) after `contextItems`. */
  private onContextMenu = (ev: Event): void => {
    ev.preventDefault();
    if (this.rightClickCanceled) {
      this.rightClickCanceled = false;
      return;
    }
    const menu = this.menuEl;
    if (menu === null) return;
    const pe = ev as MouseEvent;
    // Task 58: directive hit test — the attribute carries the index in
    // `ast.texts`; the consumer decides the entries (empty array =
    // plain menu, e. g. for a `.lib` directive). Duck-typed instead of
    // `instanceof Element`: the spec env (mock-doc) has no global
    // `Element` constructor.
    const target = ev.target as Element | null;
    const dirEl =
      target !== null && typeof target.closest === 'function'
        ? target.closest('[data-directive]')
        : null;
    if (dirEl !== null) {
      const idx = Number(dirEl.getAttribute('data-directive-index'));
      this.directiveIndex = Number.isInteger(idx) ? idx : null;
      const extra =
        this.directiveContextItems !== undefined && this.directiveIndex !== null
          ? this.directiveContextItems(this.directiveIndex)
          : [];
      void menu.openAt(pe.clientX, pe.clientY, [
        ...(this.contextItems ?? []),
        ...extra,
      ]);
      return;
    }
    this.directiveIndex = null;
    void menu.openAt(pe.clientX, pe.clientY, this.contextItems ?? []);
  };

  /** `context-select` from the hosted menu — the action lives with the
   *  consumer: `zoom-fit` fits all content into the viewBox (the menu
   *  closes itself on selection). Task 58: on a directive hit the event
   *  is re-fired from the host with `{ id, directiveIndex }` (the
   *  original is stopped — the menu only knows the id, the consumer
   *  needs the index to resolve the TEXT). */
  private onContextSelect = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ id: string }>).detail;
    if (detail.id === 'zoom-fit') void this.fitView();
    if (this.directiveIndex !== null) {
      ev.stopPropagation();
      this.el.dispatchEvent(
        new CustomEvent('context-select', {
          bubbles: true,
          composed: true,
          detail: { id: detail.id, directiveIndex: this.directiveIndex },
        })
      );
    }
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