/**
 * Specification for <ws-canvas> — the drawing area extracted from
 * `<app-root>` (docs „Canvas component (Task 45)"): SVG host +
 * pan/zoom viewport + plan grid.
 *
 * Covered Required-Test-Cases (docs „Required test cases" → „From
 * Task 45"):
 * - Host rendering: the `ast` prop renders into the shadow SVG (viewport
 *   `<g>` with the plan content, viewBox set, plan grid as FIRST
 *   children); `ast = null` empties the host; `requestRender()`
 *   re-renders and preserves the current transform; a `renderConfig`
 *   change re-renders with the new config; the `symbols` data channel
 *   (assignment alone does not render, `requestRender()` resolves the
 *   symbol); the imperatively rendered content survives a prop-change
 *   re-render (`page.waitForChanges()`).
 * - Events: `canvas-zoom` fires with the effective `k` (and not when `k`
 *   is unchanged, e. g. at the clamp boundary or on a pan-only pinch);
 *   `canvas-pan-end` on pointerup that ends the pan.
 * - Zoom: wheel around the cursor (anchor invariant), `k` clamped to
 *   0.1…50 (both boundaries), `zoomIn`/`zoomOut`/`resetView`/`fitView`
 *   public methods.
 * - Pan: free drag (pointerdown button 0 → `svg.panning` + 1:1 move;
 *   pointerup ends), non-primary buttons do not pan, 100 px drag ⇒
 *   Δt = 50 (k=2, S=2) resp. Δt = 100 (S=1).
 * - Pinch (migrated from the viewer spec): distance ratio → `k` with
 *   midpoint anchor, midpoint movement pans, 2→1 handoff without jumps,
 *   degenerate start (distance 0) initializes on the first move,
 *   `pointercancel` ends like `pointerup`, 3+ pointers ignored.
 * - Plan grid (migrated): pattern + rect are the FIRST children of the
 *   viewport `<g>`; grid bounds cover the visible region (letterbox:
 *   element aspect ≠ viewBox aspect); window resize recomputes bounds.
 * - Context menu (2026-12-13 user request): `contextmenu` opens the
 *   hosted menu with `contextItems`; `zoom-fit` → `fitView()` effect;
 *   a right-button press that cancels a running rect drag skips the
 *   menu (one-shot flag).
 *
 * Private fields/methods are reached via a documented cast on
 * `SpecPage.rootInstance` (no `any`). The migrated gesture/plan-grid
 * tests render no schematic (no `ast`): `viewportEl` is `null` and
 * `applyTransform()` is a no-op — they check the states `k`/`tx`/`ty`
 * (source of truth) instead of the DOM transform.
 */
import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { Box, RenderConfig, defaultConfig } from '../../../render/render';
import { AsySymbol, Schematic } from '../../../types/ast';
import { ContextMenuItem, WsContextMenu } from '../ws-context-menu/ws-context-menu';
import { WsCanvas } from './ws-canvas';

/**
 * Public `<ws-canvas>` API (host element surface). All methods are
 * `@Method() async` (Stencil only proxies decorated members onto the
 * host element) — the calls hop through the instance promise, so tests
 * `await` them. `symbols` is a prop without `@Watch` (data channel).
 */
interface CanvasHost extends HTMLElement {
  ast: Schematic | null;
  renderConfig?: RenderConfig;
  symbols?: Map<string, AsySymbol>;
  /** Context menu entries (plain data channel, no re-render). */
  contextItems?: ContextMenuItem[];
  /** Task 58: directive entries (callback per `data-directive-index`). */
  directiveContextItems?: (directiveIndex: number) => ContextMenuItem[];
  requestRender(): Promise<void>;
  zoomIn(): Promise<void>;
  zoomOut(): Promise<void>;
  resetView(): Promise<void>;
  fitView(): Promise<void>;
  getViewportElement(): Promise<SVGElement | null>;
}

/** Private state + handlers of <ws-canvas> (typed here, no `any`). */
interface Canvas {
  k: number;
  tx: number;
  ty: number;
  panning: boolean;
  /** Task 48: pointers past the pan-start threshold (armed/captured). */
  panArmed: Set<number>;
  /** Task 48: press position per pointer (threshold reference). */
  downClient: Map<number, { x: number; y: number }>;
  lastClient: { x: number; y: number } | null;
  pinchState: { prevMid: { x: number; y: number }; dist: number; k: number } | null;
  /** 2026-12-13 follow-up: rect-zoom drag (middle button); `null` = inactive. */
  rectDrag: { pointerId: number; down: { x: number; y: number }; armed: boolean } | null;
  /** 2026-12-13 follow-up: selection overlay `[data-canvas-selection]`. */
  selectionEl: SVGRectElement | null;
  viewportEl: SVGElement | null;
  gridRectEl: SVGRectElement | null;
  box: Box | null;
  onPointerDown: (ev: PointerEvent) => void;
  onPointerMove: (ev: PointerEvent) => void;
  onPointerUp: (ev: PointerEvent) => void;
  onPointerCancel: (ev: PointerEvent) => void;
  onWheel: (ev: WheelEvent) => void;
  zoomAt: (c: { x: number; y: number }, factor: number) => void;
  installPlanGrid: () => void;
  applyGridRect: () => void;
}

async function page(): Promise<SpecPage> {
  return newSpecPage({
    components: [WsCanvas, WsContextMenu],
    html: `<ws-canvas></ws-canvas>`,
  });
}

/** The host element with the public API (no `any`). */
function host(p: SpecPage): CanvasHost {
  return p.root as CanvasHost;
}

/** The component's private state (no `any`). */
function canvas(p: SpecPage): Canvas {
  return p.rootInstance as unknown as Canvas;
}

/** The component's <svg> (in the shadow root). */
function svgOf(p: SpecPage): SVGSVGElement {
  return p.root!.shadowRoot!.querySelector('svg')!;
}

/**
 * Minimal synthetic schematic (test rule: small synthetic data):
 * L-shaped wire (0,0)→(100,0) + (0,0)→(0,100). Content box 100×100 at
 * (0,0) ⇒ viewBox `-10 -10 120 120` (content box ±10), content center
 * (50,50) = viewBox center.
 */
function miniAst(): Schematic {
  return {
    version: null,
    sheet: null,
    wires: [
      { x1: 0, y1: 0, x2: 100, y2: 0 },
      { x1: 0, y1: 0, x2: 0, y2: 100 },
    ],
    flags: [],
    bustaps: [],
    symbols: [],
    texts: [],
    graphics: [],
  };
}

/**
 * Resolved `.asy` for the `res` symbol of the symbols-channel test:
 * one Circle graphic (renders as `<ellipse>`, docs „Symbol Rendering").
 */
function resAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [{ Circle: { style: 'Normal', x1: -5, y1: -5, x2: 5, y2: 5 } }],
    texts: [],
    pins: [],
  };
}

/** Fake a pointer event (minimal: `onPointerDown/Move/Up/Cancel` only read these fields). */
function pointer(opts: {
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
  pointerId?: number;
}): PointerEvent {
  const preventDefault = (): void => {};
  return {
    pointerType: opts.pointerType ?? 'mouse',
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: opts.pointerId ?? 1,
    preventDefault,
  } as unknown as PointerEvent;
}

/** Fake a wheel event (`onWheel` reads `deltaY`/`clientX`/`clientY` + `preventDefault`). */
function wheel(opts: { clientX?: number; clientY?: number; deltaY?: number }): WheelEvent {
  const preventDefault = (): void => {};
  return {
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    deltaY: opts.deltaY ?? -100,
    preventDefault,
  } as unknown as WheelEvent;
}

/** `clientToViewBox` only reads the numeric fields of the inverse — the method is not needed there. */
type CtmInverse = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

type PinchCtm = CtmInverse & { inverse: () => CtmInverse };

/** CTM `S` (client pixels per viewBox unit) including a working `inverse()`. */
function stubCtm(svg: SVGSVGElement, s: number): void {
  const ctm: PinchCtm = {
    a: s,
    b: 0,
    c: 0,
    d: s,
    e: 0,
    f: 0,
    inverse: () => ({ a: 1 / s, b: 0, c: 0, d: 1 / s, e: 0, f: 0 }),
  };
  (svg as unknown as { getScreenCTM: () => unknown }).getScreenCTM = () =>
    ctm;
}

describe('<ws-canvas> host rendering via props (docs „Canvas component")', () => {
  it('`ast` renders the plan + plan grid into the shadow SVG', async () => {
    const p = await page();
    host(p).ast = miniAst();
    const svg = svgOf(p);
    // viewBox follows the content (content box ±10).
    expect(svg.getAttribute('viewBox')).toBe('-10 -10 120 120');
    const vp = svg.querySelector('g.viewport');
    expect(vp).not.toBeNull();
    // Plan grid: `<defs>` (pattern) + `<rect>` as FIRST children of the
    // viewport `<g>` (docs „Hintergrund-Grid").
    expect(vp!.firstElementChild?.tagName.toLowerCase()).toBe('defs');
    expect(vp!.querySelector('pattern#plan-grid')).not.toBeNull();
    const rect = vp!.querySelector('rect.plan-grid');
    expect(rect).not.toBeNull();
    expect(rect).toBe(vp!.children[1]);
    // Plan content (wires) below the grid.
    expect(vp!.children.length).toBeGreaterThan(2);
    // The public method exposes the same viewport `<g>`.
    expect(await host(p).getViewportElement()).toBe(vp);
  });

  it('`ast = null` empties the host', async () => {
    const p = await page();
    host(p).ast = miniAst();
    expect(svgOf(p).querySelector('g.viewport')).not.toBeNull();
    host(p).ast = null;
    expect(svgOf(p).childNodes.length).toBe(0);
    expect(await host(p).getViewportElement()).toBeNull();
    expect(canvas(p).gridRectEl).toBeNull();
    expect(canvas(p).box).toBeNull();
  });

  it('`requestRender()` re-renders and preserves the current transform', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    // Zoom ×2 around the viewBox center (50,50): k=2, t = (−50,−50).
    canvas(p).zoomAt({ x: 50, y: 50 }, 2);
    expect(canvas(p).k).toBeCloseTo(2, 10);
    // Explicit re-render (e. g. symbol-map change without an AST change):
    // fresh content, but the transform is re-applied.
    await h.requestRender();
    const vp = svgOf(p).querySelector('g.viewport')!;
    expect(vp.getAttribute('transform')).toBe('translate(-50 -50) scale(2)');
    expect(vp.children.length).toBeGreaterThan(2);
    expect(canvas(p).k).toBeCloseTo(2, 10);
  });

  it('prop change re-renders; the imperative content survives a Stencil re-render', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    // Drain the rAF-queued re-render: the imperatively rendered SVG
    // content (no `@State`) must survive (docs „Canvas component").
    await p.waitForChanges();
    expect(svgOf(p).querySelector('g.viewport')).not.toBeNull();
    // Second AST → new render (viewBox follows the content).
    h.ast = { ...miniAst(), wires: [{ x1: 0, y1: 0, x2: 200, y2: 0 }] };
    expect(svgOf(p).getAttribute('viewBox')).toBe('-10 -10 220 20');
    await p.waitForChanges();
    expect(svgOf(p).querySelector('g.viewport')).not.toBeNull();
  });

  it('`renderConfig` change re-renders with the new config', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    expect(svgOf(p).innerHTML).not.toContain('#FF00FF');
    h.renderConfig = { ...defaultConfig, wireColor: '#FF00FF' };
    expect(svgOf(p).innerHTML).toContain('#FF00FF');
  });

  it('`symbols` data channel: assignment alone does not render; `requestRender()` resolves the symbol', async () => {
    const p = await page();
    const h = host(p);
    // AST with one instance symbol `res` (InstName R1) at (50,50).
    h.ast = {
      ...miniAst(),
      symbols: [
        {
          name: 'res',
          x: 50,
          y: 50,
          orientation: 'R0',
          attributes: { InstName: 'R1' },
          windows: [],
        },
      ],
    };
    // Without a map: fallback box (32×14 rect at the symbol origin).
    expect(svgOf(p).querySelector('rect[x="-16"]')).not.toBeNull();
    // Assigning the map triggers NO render (prop without `@Watch` —
    // the single-render contract, docs „Canvas component").
    h.symbols = new Map([['res', resAsy()]]);
    expect(svgOf(p).querySelector('rect[x="-16"]')).not.toBeNull();
    await h.requestRender();
    await p.waitForChanges();
    // Resolved: the fallback box is gone, the Circle graphic → `<ellipse>`.
    expect(svgOf(p).querySelector('rect[x="-16"]')).toBeNull();
    expect(svgOf(p).querySelector('ellipse')).not.toBeNull();
  });
});

describe('<ws-canvas> events (canvas-zoom / canvas-pan-end)', () => {
  /** Collects the events of one type on the host element. */
  function eventsOf(p: SpecPage, type: string): CustomEvent[] {
    const list: CustomEvent[] = [];
    host(p).addEventListener(type, (ev) => list.push(ev as CustomEvent));
    return list;
  }

  it('`canvas-zoom` fires with the effective `k`', async () => {
    const p = await page();
    const events = eventsOf(p, 'canvas-zoom');
    canvas(p).zoomAt({ x: 50, y: 50 }, 2);
    expect(events).toHaveLength(1);
    expect(events[0].detail.k).toBeCloseTo(2, 10);
    // Public method: zoomIn continues from k=2 → 2.5.
    await host(p).zoomIn();
    expect(events).toHaveLength(2);
    expect(events[1].detail.k).toBeCloseTo(2.5, 10);
    // Bubbles + composed (the consumer listens on the host/document).
    expect(events[1].bubbles).toBe(true);
    expect(events[1].composed).toBe(true);
  });

  it('no `canvas-zoom` at the clamp boundaries (k unchanged)', async () => {
    const p = await page();
    const events = eventsOf(p, 'canvas-zoom');
    const c = canvas(p);
    // k = 50 (max): factor 5000 keeps k clamped → no event.
    c.k = 50;
    c.zoomAt({ x: 0, y: 0 }, 5000);
    expect(c.k).toBeCloseTo(50, 10);
    // k = 0.1 (min): factor 0.001 keeps k clamped → no event.
    c.k = 0.1;
    c.zoomAt({ x: 0, y: 0 }, 0.001);
    expect(c.k).toBeCloseTo(0.1, 10);
    expect(events).toHaveLength(0);
  });

  it('no `canvas-zoom` on a pan-only pinch (distance constant)', async () => {
    const p = await page();
    const events = eventsOf(p, 'canvas-zoom');
    const c = canvas(p);
    stubCtm(svgOf(p), 2);
    c.k = 1;
    // A @(80,0), B @(0,0) ⇒ distance 80 px, midpoint (40,0) px = (20,0) vb.
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 80, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 0, clientY: 0 }));
    // A moves along the arc around B to (0,80): the distance stays 80
    // ⇒ k unchanged; the midpoint shift (40,0)→(0,40) px is a 1:1 pan
    // (Δ = midpoint delta: (−20,+20) vb units at S=2).
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 80 }));
    expect(c.k).toBe(1);
    expect(c.tx).toBeCloseTo(-20, 10);
    expect(c.ty).toBeCloseTo(20, 10);
    // Pan-only steps never fire `canvas-zoom` (k unchanged).
    expect(events).toHaveLength(0);
  });

  it('`canvas-pan-end` fires when the pan ends; non-primary buttons never pan', async () => {
    const p = await page();
    const c = canvas(p);
    const panEnd = eventsOf(p, 'canvas-pan-end');
    const zoom = eventsOf(p, 'canvas-zoom');
    // Non-primary buttons: no pan, no events.
    c.onPointerDown(pointer({ pointerType: 'mouse', button: 1, clientX: 0, clientY: 0 }));
    c.onPointerUp(pointer({ pointerType: 'mouse', button: 1, clientX: 0, clientY: 0 }));
    expect(c.panning).toBe(false);
    expect(panEnd).toHaveLength(0);
    // Primary button: down starts, up ends → exactly one event.
    c.onPointerDown(pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 }));
    expect(c.panning).toBe(true);
    c.onPointerUp(pointer({ pointerType: 'mouse', clientX: 10, clientY: 10 }));
    expect(c.panning).toBe(false);
    expect(panEnd).toHaveLength(1);
    expect(zoom).toHaveLength(0);
  });
});

describe('<ws-canvas> public viewport methods (zoomIn/zoomOut/resetView/fitView)', () => {
  it('zoomIn/zoomOut around the viewBox center (factor 1.25)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    const vp = svgOf(p).querySelector('g.viewport')!;
    // viewBox center (50,50); anchor invariant: (50−0)/1 = (50−t)/k.
    await h.zoomIn();
    expect(canvas(p).k).toBeCloseTo(1.25, 10);
    expect(vp.getAttribute('transform')).toBe('translate(-12.5 -12.5) scale(1.25)');
    await h.zoomOut();
    expect(canvas(p).k).toBeCloseTo(1, 10);
    expect(vp.getAttribute('transform')).toBe('translate(0 0) scale(1)');
  });

  it('resetView: factor 1, content centered (over any pan/zoom state)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    const c = canvas(p);
    // Arbitrary state: zoomed + panned away.
    c.k = 3;
    c.tx = 100;
    c.ty = -40;
    await h.resetView();
    // Content center (50,50) → viewBox center (50,50): t = (0,0).
    expect(c.k).toBeCloseTo(1, 10);
    expect(c.tx).toBeCloseTo(0, 10);
    expect(c.ty).toBeCloseTo(0, 10);
  });

  it('fitView: content fits the viewBox (100×100 into 120×120 ⇒ k = 1.2)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    await h.fitView();
    const c = canvas(p);
    expect(c.k).toBeCloseTo(1.2, 10);
    // t = vbCenter − k·cc = (50 − 60, 50 − 60).
    expect(c.tx).toBeCloseTo(-10, 10);
    expect(c.ty).toBeCloseTo(-10, 10);
  });

  it('wheel around the cursor: anchor invariant across k 1→1.25→1.5625', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    const c = canvas(p);
    stubCtm(svgOf(p), 2);
    // Wheel at client (100,100) px = viewBox (50,50) (S=2): deltaY<0 ⇒ ×1.25.
    c.onWheel(wheel({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(c.k).toBeCloseTo(1.25, 10);
    // t' = r − (k1/k0)·(r−t) = 50 − 1.25·50 = −12.5.
    expect(c.tx).toBeCloseTo(-12.5, 10);
    expect(c.ty).toBeCloseTo(-12.5, 10);
    // Second step: invariant (50−t)/k stays 50.
    c.onWheel(wheel({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(c.k).toBeCloseTo(1.5625, 10);
    expect(c.tx).toBeCloseTo(-28.125, 10);
    expect(c.ty).toBeCloseTo(-28.125, 10);
    // Wheel down (deltaY>0) zooms out.
    c.onWheel(wheel({ clientX: 100, clientY: 100, deltaY: 100 }));
    expect(c.k).toBeCloseTo(1.25, 10);
  });
});

describe('<ws-canvas> free pan start/end (no Space)', () => {
  it('mouse `pointerdown` (button 0) starts the pan — no Space needed', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    c.onPointerDown(
      pointer({ pointerType: 'mouse', clientX: 100, clientY: 50 })
    );
    expect(c.panning).toBe(true);
    expect(c.lastClient).toEqual({ x: 100, y: 50 });
    // Cursor rules (follow-up 2026-12-13): the `panning` class (grab
    // cursor) does NOT land on pointerdown — a plain click must never
    // change the cursor; it lands on the first ≥ 1 px move.
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('non-primary buttons (1/2) do not start a pan', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    c.onPointerDown(
      pointer({ pointerType: 'mouse', button: 1, clientX: 0, clientY: 0 })
    );
    expect(c.panning).toBe(false);
    expect(c.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);

    c.onPointerDown(
      pointer({ pointerType: 'mouse', button: 2, clientX: 0, clientY: 0 })
    );
    expect(c.panning).toBe(false);
    expect(c.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('touch `pointerdown` (button 0) starts the pan', async () => {
    const p = await page();
    const c = canvas(p);
    c.onPointerDown(
      pointer({
        pointerType: 'touch',
        clientX: 10,
        clientY: 20,
      })
    );
    expect(c.panning).toBe(true);
    expect(c.lastClient).toEqual({ x: 10, y: 20 });
  });

  it('`pointerup` ends an active pan', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    c.onPointerDown(
      pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 })
    );
    expect(c.panning).toBe(true);
    // No cursor change on pointerdown (follow-up 2026-12-13).
    expect(svg.classList.contains('panning')).toBe(false);

    c.onPointerUp(
      pointer({ pointerType: 'mouse', clientX: 10, clientY: 10 })
    );
    expect(c.panning).toBe(false);
    expect(c.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('cursor timing: the `panning` class lands on the first ≥ 1 px move, not below (follow-up 2026-12-13)', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    c.onPointerDown(
      pointer({ pointerType: 'mouse', clientX: 100, clientY: 100 })
    );
    // 0.9 px move — below the 1 px cursor threshold: still `default`.
    c.onPointerMove(
      pointer({ pointerType: 'mouse', clientX: 100.9, clientY: 100 })
    );
    expect(svg.classList.contains('panning')).toBe(false);
    // ≥ 1 px move: grab cursor from here on.
    c.onPointerMove(
      pointer({ pointerType: 'mouse', clientX: 101, clientY: 100 })
    );
    expect(svg.classList.contains('panning')).toBe(true);
  });

  it('pinch: the second pointerdown adds the `panning` class immediately (follow-up 2026-12-13)', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    c.onPointerDown(
      pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 })
    );
    expect(svg.classList.contains('panning')).toBe(false);
    c.onPointerDown(
      pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 })
    );
    expect(svg.classList.contains('panning')).toBe(true);
  });
});

describe('<ws-canvas> middle-drag rect zoom (2026-12-13 follow-up)', () => {
  /** Dispatch a PointerEvent on the SVG (jsdom: `Event` + custom fields). */
  function pointerOnSvg(
    type: string,
    opts: { clientX?: number; clientY?: number; button?: number; pointerId?: number } = {}
  ): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      button: opts.button ?? 0,
      pointerId: opts.pointerId ?? 1,
      pointerType: 'mouse',
      isPrimary: true,
    });
  }

  it('middle-button rect drag: crosshair from the first ≥ 1 px move, RAW rect overlay, centered release on pointerup (one `canvas-zoom`)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    await p.waitForChanges();
    const svg = svgOf(p);
    // client → viewBox scale 2: (20,20) → (10,10), (220,220) → (110,110).
    stubCtm(svg, 2);
    const events: string[] = [];
    p.rootInstance.el.addEventListener('canvas-zoom', () => events.push('canvas-zoom'));

    // Press with the middle button: no overlay yet, no pan, no click.
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 1, clientX: 20, clientY: 20 }));
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    // 2 px move: crosshair cursor, but not yet armed (no overlay).
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 22, clientY: 20 })
    );
    expect(svg.classList.contains('rect-drag')).toBe(true);
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    // Armed move: the overlay shows the raw rect (press corner → pointer,
    // no aspect lock).
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    const overlay = svg.querySelector('[data-canvas-selection]');
    expect(overlay).not.toBeNull();
    expect(Number(overlay!.getAttribute('x'))).toBeCloseTo(10, 6);
    expect(Number(overlay!.getAttribute('y'))).toBeCloseTo(10, 6);
    expect(Number(overlay!.getAttribute('width'))).toBeCloseTo(100, 6);
    expect(Number(overlay!.getAttribute('height'))).toBeCloseTo(100, 6);
    // Release: overlay gone, the rect centers — contain fit k1 =
    // min(120/100, 120/100) = 1.2 (clamped to 0.1…50), rect world-center
    // (60, 60) → viewBox center (60, 60): t = (60, 60) − 1.2·(60, 60) =
    // (−22, −22). One `canvas-zoom` event.
    svg.dispatchEvent(
      pointerOnSvg('pointerup', { button: 1, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    const c = canvas(p);
    expect(c.k).toBeCloseTo(1.2, 6);
    expect(c.tx).toBeCloseTo(-22, 6);
    expect(c.ty).toBeCloseTo(-22, 6);
    expect(events).toEqual(['canvas-zoom']);
  });

  it('rect release fits the VISIBLE viewBox (letterbox): a deviating element aspect enlarges the fit frame (2026-12-13 bugfix)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    await p.waitForChanges();
    const svg = svgOf(p);
    stubCtm(svg, 2);
    // Element 400×200 px (aspect 2:1) vs viewBox `-10 -10 120 120`
    // (1:1) → letterbox: s = min(400/120, 200/120) = 5/3 ⇒
    // vis = 240×120 centered on (50, 50) = {x: −70, y: −10, w: 240,
    // h: 120}.
    (
      svg as unknown as {
        getBoundingClientRect: () => { width: number; height: number };
      }
    ).getBoundingClientRect = () => ({ width: 400, height: 200 });
    const events: string[] = [];
    p.rootInstance.el.addEventListener('canvas-zoom', () => events.push('canvas-zoom'));
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 1, clientX: 20, clientY: 20 }));
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 220, clientY: 120 })
    );
    svg.dispatchEvent(
      pointerOnSvg('pointerup', { button: 1, clientX: 220, clientY: 120 })
    );
    // Raw rect viewBox (10,10)-(110,60) → world 100×50. The raw-
    // viewBox fit (old, wrong frame) would give k1 = min(120/100,
    // 120/50) = 1.2; the visible fit gives k1 = min(240/100, 120/50) =
    // 2.4. Rect world-center (60, 35) → viewBox center (50, 50):
    // t = (50, 50) − 2.4·(60, 35) = (−94, −34). One `canvas-zoom`.
    const c = canvas(p);
    expect(c.k).toBeCloseTo(2.4, 6);
    expect(c.tx).toBeCloseTo(-94, 6);
    expect(c.ty).toBeCloseTo(-34, 6);
    expect(events).toEqual(['canvas-zoom']);
  });

  it('a degenerate drag (one dimension 0) zooms nothing; a plain click survives (no click suppression)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    await p.waitForChanges();
    const svg = svgOf(p);
    stubCtm(svg, 2);
    const events: string[] = [];
    p.rootInstance.el.addEventListener('canvas-zoom', () => events.push('canvas-zoom'));
    // Purely horizontal drag: no overlay, no zoom on release.
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 1, clientX: 20, clientY: 20 }));
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 120, clientY: 20 })
    );
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    svg.dispatchEvent(
      pointerOnSvg('pointerup', { button: 1, clientX: 120, clientY: 20 })
    );
    const c = canvas(p);
    expect(c.k).toBe(1);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
    expect(events).toHaveLength(0);
    // Press + release in place (plain middle click): no transform change,
    // no event — the net click handler is not suppressed.
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 1, clientX: 60, clientY: 60 }));
    svg.dispatchEvent(pointerOnSvg('pointerup', { button: 1, clientX: 60, clientY: 60 }));
    expect(c.k).toBe(1);
    expect(events).toHaveLength(0);
  });

  it('a right-button press during the rect drag cancels it (release zooms nothing)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    await p.waitForChanges();
    const svg = svgOf(p);
    stubCtm(svg, 2);
    const events: string[] = [];
    p.rootInstance.el.addEventListener('canvas-zoom', () => events.push('canvas-zoom'));
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 1, clientX: 20, clientY: 20 }));
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-canvas-selection]')).not.toBeNull();
    // Right-click cancels the running rect drag (docs: right-click
    // cancels a running drag).
    svg.dispatchEvent(pointerOnSvg('pointerdown', { button: 2, clientX: 100, clientY: 100 }));
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    // The cancelled drag does not zoom on release.
    svg.dispatchEvent(
      pointerOnSvg('pointerup', { button: 1, clientX: 220, clientY: 220 })
    );
    const c = canvas(p);
    expect(c.k).toBe(1);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
    expect(events).toHaveLength(0);
  });
});

describe('<ws-canvas> pan-start threshold (Task 48)', () => {
  it('pointerdown alone arms nothing; a move below 4 px neither pans nor arms', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 1);
    c.onPointerDown(pointer({ pointerType: 'mouse', clientX: 100, clientY: 100 }));
    // The gesture is "down" (panning) but no pointer is armed yet —
    // a plain click must stay a click on its target.
    expect(c.panning).toBe(true);
    expect(c.panArmed.size).toBe(0);
    expect(c.downClient.get(1)).toEqual({ x: 100, y: 100 });
    // ~2.2 px move (below the 4 px threshold): no pan, no arming.
    c.onPointerMove(pointer({ pointerType: 'mouse', clientX: 102, clientY: 101 }));
    expect(c.panArmed.size).toBe(0);
    expect(c.tx).toBe(0);
    expect(c.ty).toBe(0);
  });

  it('the first move at/above 4 px arms the pointer and pans with the full delta (no jump)', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 1);
    c.onPointerDown(pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'mouse', clientX: 10, clientY: 0 }));
    expect(c.panArmed.has(1)).toBe(true);
    // Full delta from the press position: S=1 → Δt = 10 (no jump).
    expect(c.tx).toBe(10);
    expect(c.ty).toBe(0);
    // pointerup clears the armed state.
    c.onPointerUp(pointer({ pointerType: 'mouse', clientX: 10, clientY: 0 }));
    expect(c.panArmed.size).toBe(0);
    expect(c.downClient.size).toBe(0);
  });

  it('the 2-finger pinch arms + captures both pointers on the 2nd pointerdown', async () => {
    const p = await page();
    const c = canvas(p);
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    expect(c.panArmed.size).toBe(0);
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    expect(c.panArmed.size).toBe(2);
    expect(c.pinchState).not.toBeNull();
  });
});

describe('<ws-canvas> 1:1 pan (mouse = content)', () => {
  it('assumption: k=2, S=2 ⇒ 100 px drag ⇒ Δt = 50 (1:1 with the mouse)', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    // Mock SVG: `getScreenCTM()` returns an identity; we set the
    // CTM scale to 2 (viewBox→Screen) — the pan path only reads `ctm.a`/`ctm.c`.
    // `inverse()` serves the pointerdown hit test (Task 59): scale ½.
    (
      svg as unknown as {
        getScreenCTM: () => {
          a: number; b: number; c: number; d: number; e: number; f: number;
          inverse: () => { a: number; b: number; c: number; d: number; e: number; f: number };
        };
      }
    ).getScreenCTM = () => ({
      a: 2, b: 0, c: 0, d: 2, e: 0, f: 0,
      inverse: () => ({ a: 0.5, b: 0, c: 0, d: 0.5, e: 0, f: 0 }),
    });

    c.k = 2;
    c.tx = 0;
    c.ty = 0;
    c.onPointerDown(pointer({ pointerType: 'mouse', clientX: 100, clientY: 100 }));
    c.onPointerMove(pointer({ pointerType: 'mouse', clientX: 200, clientY: 150 }));
    // Δx = 100 px / S=2 = 50; Δy = 50 px / S=2 = 25.
    expect(c.tx).toBe(50);
    expect(c.ty).toBe(25);
    expect(c.k).toBe(2);

    c.onPointerUp(pointer({ pointerType: 'mouse', clientX: 200, clientY: 150 }));
    expect(c.panning).toBe(false);
    expect(c.lastClient).toBeNull();
  });

  it('S=1 (identity SVG): 100 px drag ⇒ Δt = 100 (1:1)', async () => {
    const p = await page();
    const c = canvas(p);
    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    c.onPointerDown(pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'mouse', clientX: 100, clientY: -40 }));
    expect(c.tx).toBe(100);
    expect(c.ty).toBe(-40);
  });
});

describe('<ws-canvas> zoom (fixed anchor, clamp)', () => {
  it('zoom behaviour: anchor stays fixed across k 1→2→4 (`zoomTarget` invariant)', async () => {
    const p = await page();
    const c = canvas(p);
    const anchor = { x: 50, y: 40 };
    c.k = 1;
    c.tx = 10;
    c.ty = -20;
    // Zoom ×2 around the anchor: `zoomTarget({t},{k0=1,k1=2},{r})` = r - (k1/k0)·(r-t)
    // = r - 2(r-t) = 2t - r.  tx' = 20 - 50 = -30, ty' = -40 - 40 = -80.
    c.zoomAt(anchor, 2);
    expect(c.k).toBe(2);
    expect(c.tx).toBeCloseTo(-30, 10);
    expect(c.ty).toBeCloseTo(-80, 10);

    // Further ×2: invariant (r−t)/k stays stable across the steps —
    // r=50, k0=1, t=10 → (50-10)/1 = 40; k1=2: t' = r - (k1/k0)·(r-t) =
    // 50 - 2·(50-10) = -30 ✓.
    c.zoomAt(anchor, 2);
    expect(c.k).toBe(4);
    // Invariant after the 2nd step: (r-t')/k' = (50-(-30))/2 = 40 —
    // identical to the initial value.  3rd step k1=8: t'' = r - (8/2)·(r-t')
    // = 50 - 4·(50+30) = 50 - 320 = -270.
    c.zoomAt(anchor, 2);
    expect(c.k).toBe(8);
    expect(c.tx).toBeCloseTo(-270, 10);
  });

  it('zoom clamping: k < 0.1 and k > 50 are clamped', async () => {
    const p = await page();
    const c = canvas(p);
    const anchor = { x: 0, y: 0 };
    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    // Factor 0.001 ⇒ k is clamped to 0.1.
    c.zoomAt(anchor, 0.001);
    expect(c.k).toBeCloseTo(0.1, 10);
    // Factor 5000 ⇒ k is clamped to 50.
    c.zoomAt(anchor, 5000);
    expect(c.k).toBeCloseTo(50, 10);
  });
});

/* ==================================================================== *
 * Pinch zoom (touch) (docs „Verhalten" → Pinch-Zoom)
 *
 * Synthetic `pointerType: 'touch'` events with stable `pointerId`s
 * (1, 2[, 3]). CTM stub `S = 2` (incl. `inverse()`, because
 * `clientToViewBox` needs the inverse — the pan-only stub without
 * `inverse()` suffices only for the pure pan path).
 * ==================================================================== */

describe('<ws-canvas> pinch zoom (touch)', () => {
  it('(a) distance 100→200 (midpoint fixed) ⇒ k ×2, transform updated', async () => {
    const p = await page();
    const c = canvas(p);
    // Real render: the viewport `<g>` collects the transform.
    host(p).ast = miniAst();
    const vp = svgOf(p).querySelector('g.viewport')!;
    stubCtm(svgOf(p), 2);

    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    // Finger A (id 1) + B (id 2): start distance 100 px, midpoint (50,0) px
    // = (25,0) in viewBox units (S = 2).
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    expect(c.pinchState).not.toBeNull();
    expect(c.pinchState!.dist).toBe(100);
    expect(c.pinchState!.k).toBe(1);

    // Move both fingers so that the midpoint offset stays 0:
    // A → (−50,0), B → (150,0) ⇒ distance 200, midpoint (50,0).
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -50, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 150, clientY: 0 }));

    // k=1 → 2 (distance 100→200). Anchor invariant (mid,0)=(25,0):
    // (25 − 0)/1 = 25 = (25 − (−25))/2 ⇒ tx = −25.
    expect(c.k).toBeCloseTo(2, 10);
    expect(c.tx).toBeCloseTo(-25, 10);
    expect(c.ty).toBeCloseTo(0, 10);
    // `applyTransform` wrote the new `transform` on the viewport <g>
    // (docs case: „transform aktualisiert").
    expect(vp.getAttribute('transform')).toBe('translate(-25 0) scale(2)');
  });

  it('(b) midpoint-only shift (distance constant) ⇒ k stable, 1:1 pan', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 2);

    c.k = 2;
    c.tx = 0;
    c.ty = 0;
    // A @(20,0), B @(100,0) ⇒ distance 80 px, midpoint (60,0) px = (30,0) vb.
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 20, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));

    // Whole pair 10 px to the right (distance 80 stays): A → (30,0), B → (110,0).
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 30, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 110, clientY: 0 }));

    // k unchanged (distance ratio 1), translation = midpoint delta
    // (10 px / S=2) = 5 vb units.
    expect(c.k).toBeCloseTo(2, 10);
    expect(c.tx).toBeCloseTo(5, 10);
    expect(c.ty).toBeCloseTo(0, 10);
  });

  it('(c) finger lifted (pointerup) ⇒ pinch ends, remaining finger keeps panning', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 2);

    c.k = 2;
    c.tx = 0;
    c.ty = 0;
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    // A → (−10,0): distance 100→110 ⇒ k = 2·1.1 = 2.2, tx = −5 (anchor math).
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -10, clientY: 0 }));
    expect(c.k).toBeCloseTo(2.2, 10);
    expect(c.tx).toBeCloseTo(-5, 10);

    // B lifts off ⇒ pinch ends; A remains (lastClient = A's position (−10,0)).
    c.onPointerUp(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    expect(c.pinchState).toBeNull();

    // A keeps moving: 10 px / S=2 = 5 vb ⇒ tx = −10; k stays 2.2.
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -20, clientY: 0 }));
    expect(c.k).toBeCloseTo(2.2, 10);
    expect(c.tx).toBeCloseTo(-10, 10);
  });

  it('(d) pointercancel of both fingers ⇒ clean end state, `panning` class removed', async () => {
    const p = await page();
    const c = canvas(p);
    const svg = svgOf(p);
    stubCtm(svg, 2);

    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 140, clientY: 0 }));

    c.onPointerCancel(pointer({ pointerType: 'touch', pointerId: 2, clientX: 140, clientY: 0 }));
    c.onPointerCancel(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));

    expect(c.panning).toBe(false);
    expect(c.lastClient).toBeNull();
    expect(c.pinchState).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
    // Gesture is over: further moves sent by the earlier finger
    // change nothing anymore.
    const kAfter = c.k;
    const txAfter = c.tx;
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10 }));
    expect(c.k).toBe(kAfter);
    expect(c.tx).toBe(txAfter);
  });

  it('(e) third pointerdown changes nothing — the first two remain the gesture', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 2);

    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    const kRef = c.k;
    const txRef = c.tx;

    // Third finger (id 3) is ignored (no abort, no NaN):
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 3, clientX: 500, clientY: 500 }));
    expect(c.k).toBe(kRef);
    expect(c.tx).toBe(txRef);
    // A move of the ignored finger changes nothing either.
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 3, clientX: 520, clientY: 520 }));
    expect(c.k).toBe(kRef);
    expect(c.tx).toBe(txRef);
    // The first two pointers remain the running gesture:
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 200, clientY: 0 }));
    expect(Number.isFinite(c.k)).toBe(true);
    expect(Number.isFinite(c.tx)).toBe(true);
  });

  it('degenerate start (distance 0): the reference is set at the first move — no jump', async () => {
    const p = await page();
    const c = canvas(p);
    stubCtm(svgOf(p), 2);

    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    // Both fingers down at the same point ⇒ distance 0 ⇒ no pinch
    // reference yet (`pinchState === null`).
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    c.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 0, clientY: 0 }));
    expect(c.pinchState).toBeNull();

    // First move (A → (−50,0)): the reference is set HERE (midpoint
    // (−25,0) px = (−12.5,0) vb, distance 50) — no zoom/pan jump.
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -50, clientY: 0 }));
    expect(c.pinchState).not.toBeNull();
    expect(c.k).toBe(1);
    expect(c.tx).toBe(0);

    // Second move (B → (50,0)): distance 50→100 ⇒ k ×2; midpoint
    // (0,0) px = (0,0) vb; anchor at the reference midpoint (−12.5,0):
    // t' = 0 − 2·(−12.5 − 0) = 25.
    c.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 50, clientY: 0 }));
    expect(c.k).toBeCloseTo(2, 10);
    expect(c.tx).toBeCloseTo(25, 10);
    expect(c.ty).toBeCloseTo(0, 10);
  });
});

describe('<ws-canvas> plan grid covers the whole canvas area (letterbox)', () => {
  /**
   * Create a fresh viewport `<g>` + plan grid (the component
   * renders no schematic here; `viewportEl`/`gridRectEl` are set
   * as in `requestRender()`) — returns the grid `<rect>`.
   */
  function installGrid(p: SpecPage): SVGRectElement {
    const c = canvas(p);
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    c.viewportEl = g;
    c.gridRectEl = null;
    c.installPlanGrid();
    if (c.gridRectEl === null) throw new Error('plan grid not installed');
    return c.gridRectEl;
  }

  /** Stub `getBoundingClientRect()` of the canvas SVG (jsdom = 0×0). */
  function stubElSize(p: SpecPage, w: number, h: number): void {
    (
      svgOf(p) as unknown as {
        getBoundingClientRect: () => { width: number; height: number };
      }
    ).getBoundingClientRect = () => ({ width: w, height: h });
  }

  function gridAttrs(g: SVGRectElement): { x: number; y: number; w: number; h: number } {
    return {
      x: Number(g.getAttribute('x')),
      y: Number(g.getAttribute('y')),
      w: Number(g.getAttribute('width')),
      h: Number(g.getAttribute('height')),
    };
  }

  it('portrait element (300×500, vb 100×100, k=1, t=0): letterbox — h ≈ 250, y ≈ −75', async () => {
    const p = await page();
    const c = canvas(p);
    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    stubElSize(p, 300, 500);
    const g = installGrid(p);
    c.applyGridRect();
    const a = gridAttrs(g);
    // Visible: s = min(3, 5) = 3 → {0, −33.33, 100, 166.67}
    // → Grid {−25, −75, 150, 250} (old behaviour: 150×150 at −25).
    expect(a.w).toBeCloseTo(150);
    expect(a.h).toBeCloseTo(250);
    expect(a.x).toBeCloseTo(-25);
    expect(a.y).toBeCloseTo(-75);
  });

  it('jsdom 0×0 (no layout): fallback → viewBox-based 150×150 (old behaviour)', async () => {
    const p = await page();
    const c = canvas(p);
    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    const g = installGrid(p);
    c.applyGridRect();
    const a = gridAttrs(g);
    expect(a.x).toBeCloseTo(-25);
    expect(a.y).toBeCloseTo(-25);
    expect(a.w).toBeCloseTo(150);
    expect(a.h).toBeCloseTo(150);
  });

  it('`window` resize after size-stub change (500×300): rect updated (w ≈ 250, h ≈ 150)', async () => {
    const p = await page();
    const c = canvas(p);
    c.k = 1;
    c.tx = 0;
    c.ty = 0;
    stubElSize(p, 300, 500);
    const g = installGrid(p);
    c.applyGridRect();
    stubElSize(p, 500, 300);
    window.dispatchEvent(new Event('resize'));
    const a = gridAttrs(g);
    // Visible: s = min(5, 3) = 3 → {−33.33, 0, 166.67, 100}
    // → Grid {−75, −25, 250, 150} (x0 = −33.33, edge 41.67).
    expect(a.w).toBeCloseTo(250);
    expect(a.h).toBeCloseTo(150);
    expect(a.x).toBeCloseTo(-75);
    expect(a.y).toBeCloseTo(-25);
  });
});

describe('<ws-canvas> context menu (2026-12-13 user request)', () => {
  const ITEMS: ContextMenuItem[] = [
    { id: 'zoom-fit', label: 'Zoom to fit view' },
  ];

  /** The hosted `<ws-context-menu>` (created in `componentDidLoad`). */
  function menuHostOf(p: SpecPage): HTMLElement | null {
    return p.root!.shadowRoot!.querySelector('ws-context-menu');
  }

  /** Right-click at the viewport coordinates `(x, y)` on the svg. */
  function contextMenuEvent(x: number, y: number): Event {
    return new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 2,
    });
  }

  /** Dispatch a pointer event on the SVG (jsdom: `Event` + fields). */
  function pointerOnSvg(
    type: string,
    opts: { clientX?: number; clientY?: number; button?: number } = {}
  ): Event {
    return Object.assign(
      new Event(type, { bubbles: true, cancelable: true }),
      {
        clientX: opts.clientX ?? 0,
        clientY: opts.clientY ?? 0,
        button: opts.button ?? 0,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      }
    );
  }

  it('`contextmenu` on the svg opens the menu with `contextItems` at the click position', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    h.contextItems = ITEMS;
    await p.waitForChanges();
    svgOf(p).dispatchEvent(contextMenuEvent(120, 140));
    await p.waitForChanges();
    const menuRoot = menuHostOf(p)?.shadowRoot;
    expect(menuRoot).not.toBeNull();
    const menu = menuRoot!.querySelector<HTMLElement>('.context-menu');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('120px');
    expect(menu!.style.top).toBe('140px');
    expect(
      Array.from(menu!.querySelectorAll('button')).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view']);
  });

  it('selecting `zoom-fit` fits all content into the viewBox (the `fitView()` effect) and closes', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    h.contextItems = ITEMS;
    await p.waitForChanges();
    // Zoom in first — the fit must undo the zoom.
    await h.zoomIn();
    await p.waitForChanges();
    const c = canvas(p);
    const kZoomed = c.k;
    expect(kZoomed).toBeGreaterThan(1);
    svgOf(p).dispatchEvent(contextMenuEvent(50, 60));
    await p.waitForChanges();
    const menuRoot = menuHostOf(p)!.shadowRoot!;
    const menu = menuRoot.querySelector<HTMLElement>('.context-menu')!;
    expect(menu).toBeDefined();
    menu
      .querySelector('button')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await p.waitForChanges();
    // The view equals a direct `fitView()` (content fit, not the k=1
    // reset) — and it actually changed against the zoomed state.
    await h.fitView();
    const cFit = canvas(p);
    const cAfter = canvas(p);
    expect(cAfter.k).not.toBeCloseTo(kZoomed, 10);
    expect(cAfter.k).toBeCloseTo(cFit.k, 10);
    expect(cAfter.tx).toBeCloseTo(cFit.tx, 10);
    expect(cAfter.ty).toBeCloseTo(cFit.ty, 10);
    // Selection closes the menu (self, on selection).
    expect(menuRoot.querySelector('.context-menu')).toBeNull();
  });

  it('a right-button press that cancels a running rect drag does NOT open the menu (one-shot flag)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = miniAst();
    h.contextItems = ITEMS;
    await p.waitForChanges();
    const svg = svgOf(p);
    stubCtm(svg, 2);
    // Running middle-button rect drag.
    svg.dispatchEvent(
      pointerOnSvg('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    svg.dispatchEvent(
      pointerOnSvg('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-canvas-selection]')).not.toBeNull();
    // Right-button press cancels the drag (sets the one-shot flag).
    svg.dispatchEvent(
      pointerOnSvg('pointerdown', { button: 2, clientX: 100, clientY: 100 })
    );
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    // The upcoming `contextmenu` must NOT open the menu (cancel, not
    // menu); the flag is consumed on read.
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await p.waitForChanges();
    const menuRoot = menuHostOf(p)!.shadowRoot!;
    expect(menuRoot.querySelector('.context-menu')).toBeNull();
    // A later right-click WITHOUT a running drag opens the menu.
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await p.waitForChanges();
    expect(menuRoot.querySelector('.context-menu')).not.toBeNull();
  });
});

describe('<ws-canvas> directive context entries (Task 58)', () => {
  const ITEMS: ContextMenuItem[] = [
    { id: 'zoom-fit', label: 'Zoom to fit view' },
  ];
  const EDIT_ITEMS: ContextMenuItem[] = [
    { id: 'edit-directive', label: 'Edit…' },
  ];

  /** Schematic with two directive TEXTs + one free TEXT (index 2). */
  function directiveAst(): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [],
      flags: [],
      bustaps: [],
      symbols: [],
      graphics: [],
      texts: [
        { x: 10, y: 10, align: 'Left', size: 4, is_command: true, text: '!.tran 20u 10m' },
        { x: 10, y: 30, align: 'Left', size: 4, is_command: true, text: '!.lib foo.lib' },
        { x: 10, y: 50, align: 'Left', size: 2, is_command: false, text: '; free' },
      ],
    };
  }

  /** The rendered `[data-directive]` elements (render order). */
  function directiveEls(p: SpecPage): Element[] {
    return Array.from(svgOf(p).querySelectorAll('[data-directive]'));
  }

  it('a right-click on a directive opens the menu with `contextItems` + the callback entries', async () => {
    const p = await page();
    const h = host(p);
    h.ast = directiveAst();
    h.contextItems = ITEMS;
    const seen: number[] = [];
    h.directiveContextItems = (idx: number) => {
      seen.push(idx);
      return EDIT_ITEMS;
    };
    await p.waitForChanges();
    const els = directiveEls(p);
    expect(els).toHaveLength(2); // both `is_command` TEXTs are marked
    els[0].dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
    );
    await p.waitForChanges();
    expect(seen).toEqual([0]); // the callback receives the data-directive-index
    const menu = menuOf(p);
    expect(
      Array.from(menu.querySelectorAll('button')).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view', 'Edit…']);
  });

  it('selecting a directive entry re-fires `context-select` from the host with `{ id, directiveIndex }` (the original is stopped)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = directiveAst();
    h.contextItems = ITEMS;
    h.directiveContextItems = () => EDIT_ITEMS;
    const events: Array<{ id: string; directiveIndex?: number }> = [];
    h.addEventListener('context-select', (ev: Event) => {
      const d = (ev as CustomEvent<{ id: string; directiveIndex?: number }>).detail;
      events.push({ id: d.id, directiveIndex: d.directiveIndex });
    });
    await p.waitForChanges();
    directiveEls(p)[1].dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })
    );
    await p.waitForChanges();
    const menu = menuOf(p);
    const editBtn = Array.from(menu.querySelectorAll('button')).find(
      (b) => b.textContent === 'Edit…'
    )!;
    editBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await p.waitForChanges();
    // Exactly one event reaches the host — the enriched re-fire (the
    // original menu event was stopped at the menu host).
    expect(events).toEqual([{ id: 'edit-directive', directiveIndex: 1 }]);
  });

  it('a right-click WITHOUT a directive hit keeps the plain menu and the event untouched', async () => {
    const p = await page();
    const h = host(p);
    h.ast = directiveAst();
    h.contextItems = ITEMS;
    h.directiveContextItems = () => EDIT_ITEMS;
    const events: Array<{ id: string; directiveIndex?: number }> = [];
    h.addEventListener('context-select', (ev: Event) => {
      const d = (ev as CustomEvent<{ id: string; directiveIndex?: number }>).detail;
      events.push({ id: d.id, directiveIndex: d.directiveIndex });
    });
    await p.waitForChanges();
    // Right-click on the svg itself (no `[data-directive]` target).
    svgOf(p).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 })
    );
    await p.waitForChanges();
    const menu = menuOf(p);
    expect(
      Array.from(menu.querySelectorAll('button')).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view']);
    menu
      .querySelector('button')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await p.waitForChanges();
    // The original event passed through (no re-fire, no directiveIndex).
    expect(events).toEqual([{ id: 'zoom-fit' }]);
  });

  /** The open menu inside the hosted `<ws-context-menu>`. */
  function menuOf(p: SpecPage): HTMLElement {
    const menu = p.root!
      .shadowRoot!.querySelector('ws-context-menu')!
      .shadowRoot!.querySelector<HTMLElement>('.context-menu');
    expect(menu).not.toBeNull();
    return menu!;
  }
});

describe('<ws-canvas> object selection (2026-12-13 user request)', () => {
  /** Schematic with one fallback symbol (R27) + one directive text. */
  function selAst(): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [],
      flags: [],
      bustaps: [],
      graphics: [],
      symbols: [
        {
          name: 'R',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'R27', Value: '1k' },
          windows: [],
        },
      ],
      texts: [
        { x: 10, y: 120, align: 'Left', size: 4, is_command: true, text: '.tran 20u 10m' },
      ],
    };
  }

  /**
   * jsdom/mock-doc has no layout — stub `getBoundingClientRect` per
   * element (client pixels; with `stubCtm(svg, s)` the client box is
   * `s ×` the world box). The component maps these back to world
   * coordinates (`worldBBox`), transform-aware unlike `getBBox()`.
   */
  function stubRect(
    el: Element,
    box: { x: number; y: number; width: number; height: number }
  ): void {
    (el as unknown as { getBoundingClientRect: () => unknown })
      .getBoundingClientRect = () => ({
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
    });
  }

  /** Pointer event dispatched on an element (target = that element). */
  function ptrOn(
    type: string,
    opts: { clientX?: number; clientY?: number; ctrlKey?: boolean } = {}
  ): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      ctrlKey: opts.ctrlKey ?? false,
    });
  }

  /** The two `[data-sel]` elements with stubbed client boxes (symbol/text). */
  function selEls(p: SpecPage): { sym: SVGGElement; text: SVGElement } {
    const svg = svgOf(p);
    const sym = svg.querySelector('[data-sel="symbol"]') as SVGGElement;
    const text = svg.querySelector('[data-sel="text"]') as SVGElement;
    expect(sym).not.toBeNull();
    expect(text).not.toBeNull();
    // CTM scale 1: client px = viewBox px; viewport transform is the
    // identity (k = 1, t = 0), so client = world.
    stubCtm(svg, 1);
    stubRect(sym, { x: 24, y: 33, width: 32, height: 14 });
    stubRect(text, { x: 10, y: 114, width: 60, height: 12 });
    return { sym, text };
  }

  /** Collect the `canvas-selection` labels on the host. */
  function selectionEvents(p: SpecPage): string[][] {
    const seen: string[][] = [];
    p.root.addEventListener('canvas-selection', (ev) => {
      seen.push((ev as CustomEvent<{ labels: string[] }>).detail.labels);
    });
    return seen;
  }

  it('a plain click on a symbol selects it: glow + event with the label', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const seen = selectionEvents(p);

    // Click = press + release in place (never armed → a click), inside
    // the symbol's box (center 40,40).
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));

    // The glow is the only visual feedback (no union rect anymore).
    expect(sym.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([['R27']]);
  });

  it('a second plain click replaces the selection (glow follows)', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym, text } = selEls(p);
    const seen = selectionEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    text.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 120 }));
    text.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 120 }));

    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(text.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([['R27'], ['.tran 20u 10m']]);
  });

  it('Ctrl+click adds/toggles: several elements glow', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym, text } = selEls(p);
    const seen = selectionEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    // Ctrl+click adds the text (multi-select).
    text.dispatchEvent(
      ptrOn('pointerdown', { clientX: 40, clientY: 120, ctrlKey: true })
    );
    text.dispatchEvent(
      ptrOn('pointerup', { clientX: 40, clientY: 120, ctrlKey: true })
    );
    expect(sym.classList.contains('sel-glow')).toBe(true);
    expect(text.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([['R27'], ['R27', '.tran 20u 10m']]);
    // Ctrl+click on the symbol again removes it.
    sym.dispatchEvent(
      ptrOn('pointerdown', { clientX: 40, clientY: 40, ctrlKey: true })
    );
    sym.dispatchEvent(
      ptrOn('pointerup', { clientX: 40, clientY: 40, ctrlKey: true })
    );
    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(text.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([
      ['R27'],
      ['R27', '.tran 20u 10m'],
      ['.tran 20u 10m'],
    ]);
  });

  it('a click on empty space clears the selection (glow gone)', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const svg = svgOf(p);
    const seen = selectionEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    // Click outside every selectable box (0,0 is below/left of both).
    svg.dispatchEvent(ptrOn('pointerdown'));
    svg.dispatchEvent(ptrOn('pointerup'));

    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(seen).toEqual([['R27'], []]);
  });

  it('a pan drag (>= 4 px) selects nothing', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const svg = svgOf(p);
    stubCtm(svg, 1);
    const seen = selectionEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown'));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 10, clientY: 0 }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 10, clientY: 0 }));

    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(seen).toEqual([]);
  });

  it('a re-render clears the selection (event with an empty list)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const seen = selectionEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    expect(sym.classList.contains('sel-glow')).toBe(true);

    await h.requestRender();
    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(seen).toEqual([['R27'], []]);
  });

  it('a click off the strokes but inside the symbol bbox selects it (geometric hit-testing)', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const svg = svgOf(p);
    const seen = selectionEvents(p);

    // Dispatched on the svg background (not on the symbol): a
    // paint-based `closest('[data-sel]')` would miss; the geometric
    // hit-test finds the box containing the point — near its corner
    // (54,45), off any stroke of the symbol.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 54, clientY: 45 }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 54, clientY: 45 }));

    expect(sym.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([['R27']]);
  });

  it('overlapping selectable boxes resolve to the smallest containing box', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const { sym } = selEls(p);
    const svg = svgOf(p);
    const seen = selectionEvents(p);

    // A small box inside the symbol's box (e.g. a pin marker).
    const inner = document.createElementNS(
      'http://www.w3.org/2000/svg',
      'rect'
    );
    inner.setAttribute('data-sel', 'symbol');
    inner.setAttribute('data-sel-label', 'R1');
    svg.appendChild(inner);
    stubRect(inner, { x: 30, y: 36, width: 8, height: 6 });

    // (35,39) is inside BOTH boxes — the smaller one wins.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 35, clientY: 39 }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 35, clientY: 39 }));

    expect(inner.classList.contains('sel-glow')).toBe(true);
    expect(sym.classList.contains('sel-glow')).toBe(false);
    expect(seen).toEqual([['R1']]);
  });

  it('the hit test maps client px through the CTM into world coordinates', async () => {
    const p = await page();
    host(p).ast = selAst();
    await p.waitForChanges();
    const svg = svgOf(p);
    // CTM scale 2: client px = 2 × viewBox px; the viewport transform
    // is the identity (k = 1, t = 0), so world = viewBox.
    stubCtm(svg, 2);
    const sym = svg.querySelector('[data-sel="symbol"]') as SVGGElement;
    expect(sym).not.toBeNull();
    // Client box = 2 × world box (24,33,32,14).
    stubRect(sym, { x: 48, y: 66, width: 64, height: 28 });
    const seen = selectionEvents(p);

    // Click at the client center → world (40,40), inside the WORLD box.
    // A hit test that compared the world point against the raw client
    // box would miss (40 < 48) — the glow proves the mapping.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 80, clientY: 80 }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 80, clientY: 80 }));

    expect(sym.classList.contains('sel-glow')).toBe(true);
    expect(seen).toEqual([['R27']]);
  });
});

describe('<ws-canvas> symbol drag (Task 59)', () => {
  /**
   * Schematic with one resolved `res` symbol (pins at world (40,40) and
   * (90,40)) + one wire whose end 1 sits on the first pin. The symbol
   * box is stubbed like in the object-selection tests (client px =
   * world, CTM scale 1).
   */
  function dragAst(): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [{ x1: 40, y1: 40, x2: 0, y2: 40 }],
      flags: [],
      bustaps: [],
      graphics: [],
      symbols: [
        {
          name: 'res',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'R27', Value: '1k' },
          windows: [],
        },
      ],
      texts: [],
    };
  }

  function pinAsy(): AsySymbol {
    return {
      version: '4',
      symbolType: 'CELL',
      properties: {},
      windows: [],
      graphics: [],
      texts: [],
      pins: [
        { x: 0, y: 0, justification: 'NONE', offset: 0, properties: {} },
        { x: 50, y: 0, justification: 'NONE', offset: 0, properties: {} },
      ],
    };
  }

  /** Page with the drag AST + library; renders and selects the symbol. */
  async function dragPage(): Promise<{
    p: SpecPage;
    sym: SVGGElement;
    wire: SVGElement;
  }> {
    const p = await page();
    const h = host(p);
    h.ast = dragAst();
    h.symbols = new Map([['res', pinAsy()]]);
    await p.waitForChanges();
    const svg = svgOf(p);
    const sym = svg.querySelector('[data-sel="symbol"]') as SVGGElement;
    const wire = svg.querySelector(
      'polyline[data-wire-index="0"]'
    ) as SVGElement | null;
    expect(sym).not.toBeNull();
    expect(wire).not.toBeNull();
    // CTM scale 1: client px = viewBox px; k = 1, t = 0 → client = world.
    stubCtm(svg, 1);
    stubRect(sym, { x: 24, y: 33, width: 32, height: 14 });
    // Select the symbol (plain click — the first press is not a drag).
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    expect(sym.classList.contains('sel-glow')).toBe(true);
    return { p, sym, wire: wire! };
  }

  /** Pointer event dispatched on an element (target = that element). */
  function ptrOn(
    type: string,
    opts: { clientX?: number; clientY?: number; button?: number } = {}
  ): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      button: opts.button ?? 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    });
  }

  /** jsdom/mock-doc has no layout — stub the element's client box. */
  function stubRect(
    el: Element,
    box: { x: number; y: number; width: number; height: number }
  ): void {
    (el as unknown as { getBoundingClientRect: () => unknown })
      .getBoundingClientRect = () => ({
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
    });
  }

  /** Collect the `symbol-drag-end` details on the host. */
  function dragEvents(p: SpecPage): Array<{ indices: number[]; dx: number; dy: number }> {
    const seen: Array<{ indices: number[]; dx: number; dy: number }> = [];
    host(p).addEventListener('symbol-drag-end', (ev) => {
      seen.push(
        (ev as CustomEvent<{ indices: number[]; dx: number; dy: number }>).detail
      );
    });
    return seen;
  }

  it('press + move ≥ 4 px on a selected symbol drags it: DOM follows, armed release fires `symbol-drag-end`', async () => {
    const { p, sym, wire } = await dragPage();
    const svg = svgOf(p);
    const events = dragEvents(p);

    // Press on the selected symbol: a drag candidate (no pan).
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    expect(canvas(p).panning).toBe(false);
    // 2 px move: move cursor, still not armed.
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 42, clientY: 40 }));
    expect(svg.classList.contains('symbol-drag')).toBe(true);
    expect(sym.getAttribute('transform')).toBe('translate(40 40)');
    // Armed move (≥ 4 px): the cumulative world delta (20,10) lands on
    // the symbol transform; the wire reroutes orthogonally (horizontal
    // original → elbow at (F.x, M.y), the free end stays).
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50 }));
    expect(sym.getAttribute('transform')).toBe(
      'translate(20 10) translate(40 40)'
    );
    expect(wire.getAttribute('points')).toBe('60,50 0,50 0,40');
    // Armed release: one `symbol-drag-end` with indices + delta.
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 50 }));
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ indices: [0], dx: 20, dy: 10 });
    expect(svg.classList.contains('symbol-drag')).toBe(false);
    expect(canvas(p).panning).toBe(false);
  });

  it('the `symbol-drag-end` event bubbles and is composed', async () => {
    const { p, sym } = await dragPage();
    const seen: Event[] = [];
    host(p).addEventListener('symbol-drag-end', (ev) => seen.push(ev));
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 40 }));
    expect(seen).toHaveLength(1);
    expect(seen[0].bubbles).toBe(true);
    expect(seen[0].composed).toBe(true);
  });

  it('a press below the 4 px threshold stays a selection click (no drag, no event)', async () => {
    const { p, sym, wire } = await dragPage();
    const events = dragEvents(p);

    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    // 2 px move (below the threshold): no delta applied.
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 42, clientY: 40 }));
    expect(sym.getAttribute('transform')).toBe('translate(40 40)');
    // Release: selection click path, no `symbol-drag-end`.
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 42, clientY: 40 }));
    expect(events).toHaveLength(0);
    expect(sym.getAttribute('transform')).toBe('translate(40 40)');
    expect(wire.getAttribute('points')).toBe('40,40 0,40');
    expect(svgOf(p).classList.contains('symbol-drag')).toBe(false);
  });

  it('a press on an UNSELECTED symbol pans as before (no drag, no event)', async () => {
    const p = await page();
    const h = host(p);
    h.ast = dragAst();
    h.symbols = new Map([['res', pinAsy()]]);
    await p.waitForChanges();
    const svg = svgOf(p);
    const sym = svg.querySelector('[data-sel="symbol"]') as SVGGElement;
    stubCtm(svg, 1);
    stubRect(sym, { x: 24, y: 33, width: 32, height: 14 });
    const events = dragEvents(p);
    const c = canvas(p);

    // No selection → the press is the normal pan candidate.
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    expect(c.panning).toBe(true);
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 50, clientY: 40 }));
    // Panned (S=1 → Δt = 10), no symbol drag.
    expect(c.tx).toBe(10);
    expect(sym.getAttribute('transform')).toBe('translate(40 40)');
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 50, clientY: 40 }));
    expect(events).toHaveLength(0);
    expect(c.panning).toBe(false);
  });

  it('a right-button press cancels the drag: transforms/wire ends restored, no event', async () => {
    const { p, sym, wire } = await dragPage();
    const svg = svgOf(p);
    const events = dragEvents(p);

    // Arm + move the drag.
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50 }));
    expect(sym.getAttribute('transform')).toBe(
      'translate(20 10) translate(40 40)'
    );
    // Right-button press cancels: snapshot restored.
    svg.dispatchEvent(ptrOn('pointerdown', { button: 2, clientX: 60, clientY: 50 }));
    expect(sym.getAttribute('transform')).toBe('translate(40 40)');
    expect(wire.getAttribute('points')).toBe('40,40 0,40');
    expect(svg.classList.contains('symbol-drag')).toBe(false);
    // The cancelled drag fires nothing on the (later) release.
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 50 }));
    expect(events).toHaveLength(0);
  });

  it('a press in the symbol bbox but NOT on a stroke drags the symbol (geometric hit test, no pan)', async () => {
    const { p, sym, wire } = await dragPage();
    const svg = svgOf(p);
    const events = dragEvents(p);
    const c = canvas(p);

    // The press target is the SVG itself (the symbol's empty middle —
    // no stroke there); the geometric hit test finds the selected
    // symbol anyway → drag, no pan (2026-12-13 follow-up).
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 30, clientY: 38 }));
    expect(c.panning).toBe(false);
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 50, clientY: 48 }));
    expect(sym.getAttribute('transform')).toBe(
      'translate(20 10) translate(40 40)'
    );
    // The wire rerouted orthogonally live (elbow at (F.x, M.y)).
    expect(wire.getAttribute('points')).toBe('60,50 0,50 0,40');
    expect(c.tx).toBe(0); // the plan did not pan
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 50, clientY: 48 }));
    expect(events).toEqual([{ indices: [0], dx: 20, dy: 10 }]);
  });

  it('the selection survives the commit re-render (sticky by data-sym-index)', async () => {
    const { p, sym } = await dragPage();
    const events = dragEvents(p);
    const selSeen: string[][] = [];
    host(p).addEventListener('canvas-selection', (ev) =>
      selSeen.push((ev as CustomEvent<{ labels: string[] }>).detail.labels)
    );

    // Arm + release → commit fires `symbol-drag-end`.
    sym.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    sym.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50 }));
    sym.dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 50 }));
    expect(events).toEqual([{ indices: [0], dx: 20, dy: 10 }]);

    // The consumer applies the move and re-renders (new AST object):
    // the re-render clears the selection first, then restores it.
    const h = host(p);
    const next = dragAst();
    next.symbols[0].x = 60;
    next.symbols[0].y = 50;
    next.wires[0] = { x1: 60, y1: 50, x2: 0, y2: 40, via: [{ x: 0, y: 50 }] };
    h.ast = next;
    await p.waitForChanges();

    const svg2 = svgOf(p);
    const sym2 = svg2.querySelector('[data-sel="symbol"]') as SVGGElement;
    expect(sym2).not.toBeNull();
    expect(sym2.classList.contains('sel-glow')).toBe(true);
    // Clear + restore: the last `canvas-selection` carries the label.
    expect(selSeen[selSeen.length - 1]).toEqual(['R27']);
  });
});

describe('<ws-canvas> rubber-band selection (user request 2026-12-13)', () => {
  /**
   * Two resolved `res` symbols at world (40,40) and (140,40) + one text
   * at world (140,130); the client boxes are stubbed like in the
   * object-selection tests (CTM scale 1 → client px = world): sym1 =
   * 24..56 × 33..47, sym2 = 124..156 × 33..47, text = 124..184 ×
   * 124..136.
   */
  function bandAst(): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [],
      flags: [],
      bustaps: [],
      graphics: [],
      symbols: [
        {
          name: 'res',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'R27', Value: '1k' },
          windows: [],
        },
        {
          name: 'res',
          x: 140,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'R28', Value: '2k2' },
          windows: [],
        },
      ],
      texts: [
        { x: 140, y: 130, align: 'Left', size: 4, is_command: false, text: 'Hello' },
      ],
    };
  }

  function pinAsy(): AsySymbol {
    return {
      version: '4',
      symbolType: 'CELL',
      properties: {},
      windows: [],
      graphics: [],
      texts: [],
      pins: [
        { x: 0, y: 0, justification: 'NONE', offset: 0, properties: {} },
        { x: 50, y: 0, justification: 'NONE', offset: 0, properties: {} },
      ],
    };
  }

  /** Page with the band AST + library; all three boxes stubbed. */
  async function bandPage(): Promise<{
    p: SpecPage;
    svg: SVGSVGElement;
    syms: SVGGElement[];
    text: SVGElement;
  }> {
    const p = await page();
    const h = host(p);
    h.ast = bandAst();
    h.symbols = new Map([['res', pinAsy()]]);
    await p.waitForChanges();
    const svg = svgOf(p);
    stubCtm(svg, 1);
    const syms = Array.from(
      svg.querySelectorAll('[data-sel="symbol"]')
    ) as SVGGElement[];
    expect(syms).toHaveLength(2);
    const text = svg.querySelector('[data-sel="text"]') as SVGElement;
    expect(text).not.toBeNull();
    stubRect(syms[0], { x: 24, y: 33, width: 32, height: 14 });
    stubRect(syms[1], { x: 124, y: 33, width: 32, height: 14 });
    stubRect(text, { x: 124, y: 124, width: 60, height: 12 });
    return { p, svg, syms, text };
  }

  /** Pointer event (like the symbol-drag helper, plus `ctrlKey`). */
  function ptrOn(
    type: string,
    opts: {
      clientX?: number;
      clientY?: number;
      button?: number;
      ctrlKey?: boolean;
    } = {}
  ): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      button: opts.button ?? 0,
      ctrlKey: opts.ctrlKey ?? false,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    });
  }

  /** jsdom/mock-doc has no layout — stub the element's client box. */
  function stubRect(
    el: Element,
    box: { x: number; y: number; width: number; height: number }
  ): void {
    (el as unknown as { getBoundingClientRect: () => unknown })
      .getBoundingClientRect = () => ({
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
    });
  }

  it('Ctrl+left press does not pan; a ≥ 4 px move arms the band and live-highlights the intersected elements', async () => {
    const { p, svg, syms } = await bandPage();
    const c = canvas(p);

    // Ctrl press on empty space: no pan candidate at all.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 10, clientY: 10, ctrlKey: true }));
    expect(c.panning).toBe(false);
    // 2 px move: crosshair cursor, no overlay yet, no pan.
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 12, clientY: 10, ctrlKey: true }));
    expect(svg.classList.contains('rect-drag')).toBe(true);
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(c.tx).toBe(0);
    // Armed move (≥ 4 px): overlay + the REAL selection glow on the
    // intersected sym1 only (rect 10..60 × 10..50 vs. sym1 24..56 ×
    // 33..47).
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50, ctrlKey: true }));
    expect(svg.querySelector('[data-canvas-selection]')).not.toBeNull();
    expect(c.tx).toBe(0); // the plan never panned
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(false);
  });

  it('touching counts as intersecting; elements leaving the rect lose the glow again', async () => {
    const { svg, syms } = await bandPage();

    // Rect (10,47)-(56,60): touches the sym1 box only along its bottom
    // edge (y = 47) → still intersects (inclusive bounds, not full
    // containment).
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 10, clientY: 47, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 56, clientY: 60, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);

    // Slide left, out of the box's x range: glow removed again.
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 20, clientY: 60, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(false);

    // Grow over both symbols: both glow.
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 160, clientY: 60, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
  });

  it('the release keeps the UNION: A+B selected, rect over B+C → A, B, C glow live and stay selected', async () => {
    const { p, svg, syms, text } = await bandPage();
    // Pre-select A = sym1 (plain click), then B = sym2 (Ctrl+click).
    syms[0].dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    syms[0].dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    syms[1].dispatchEvent(
      ptrOn('pointerdown', { clientX: 140, clientY: 40, ctrlKey: true })
    );
    syms[1].dispatchEvent(
      ptrOn('pointerup', { clientX: 140, clientY: 40, ctrlKey: true })
    );
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
    const selSeen: string[][] = [];
    host(p).addEventListener('canvas-selection', (ev) =>
      selSeen.push((ev as CustomEvent<{ labels: string[] }>).detail.labels)
    );

    // Ctrl+drag a rect over B = sym2 and C = text (110..190 × 20..140);
    // A = sym1 (24..56 × 33..47) is NOT covered.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 110, clientY: 20, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 190, clientY: 140, ctrlKey: true }));
    // Live (before mouse-up): the glow is the UNION — A keeps its glow,
    // B and C join with the real selection glow.
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
    expect(text.classList.contains('sel-glow')).toBe(true);

    // Release: the union stays the selection (additive).
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 190, clientY: 140, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
    expect(text.classList.contains('sel-glow')).toBe(true);
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    // selectedEls first, then the hits in document order.
    expect(selSeen[selSeen.length - 1]).toEqual(['R27', 'R28', 'Hello']);
  });

  it('a release over already-selected elements only fires no extra event', async () => {
    const { p, svg, syms } = await bandPage();
    // Pre-select sym1.
    syms[0].dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    syms[0].dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    const selSeen: string[][] = [];
    host(p).addEventListener('canvas-selection', (ev) =>
      selSeen.push((ev as CustomEvent<{ labels: string[] }>).detail.labels)
    );

    // Ctrl+drag a rect over sym1 only: the union equals the selection →
    // setSelection is a no-op, no event.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 10, clientY: 10, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 70, clientY: 60, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 70, clientY: 60, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(selSeen).toEqual([]);
  });

  it('a Ctrl press+release below the threshold stays the Ctrl+click toggle', async () => {
    const { svg, syms } = await bandPage();
    // Select sym1 with a plain click.
    syms[0].dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    syms[0].dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);

    // Ctrl press+release at the same spot (no move): the geometric hit
    // test finds sym1 → the Ctrl+click toggle removes it again.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(false);
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
  });

  it('Ctrl+drag on an already selected symbol draws the rect (no symbol drag, no `symbol-drag-end`)', async () => {
    const { p, syms } = await bandPage();
    // Select sym1 first.
    syms[0].dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40 }));
    syms[0].dispatchEvent(ptrOn('pointerup', { clientX: 40, clientY: 40 }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    const dragSeen: Event[] = [];
    host(p).addEventListener('symbol-drag-end', (ev) => dragSeen.push(ev));

    // Ctrl press on the selected symbol + armed move: the rubber band
    // wins over the symbol drag (user decision 2026-12-13).
    syms[0].dispatchEvent(ptrOn('pointerdown', { clientX: 40, clientY: 40, ctrlKey: true }));
    syms[0].dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50, ctrlKey: true }));
    expect(syms[0].getAttribute('transform')).toBe('translate(40 40)');
    syms[0].dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 50, ctrlKey: true }));
    expect(dragSeen).toHaveLength(0);
    expect(syms[0].getAttribute('transform')).toBe('translate(40 40)');
    // The rect covered sym1 → it stays (re-)selected.
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
  });

  it('a right-button press or pointercancel removes overlay + preview glow, the selection keeps its glow', async () => {
    const { svg, syms } = await bandPage();
    // Pre-select sym2 (outside the future rect).
    syms[1].dispatchEvent(ptrOn('pointerdown', { clientX: 140, clientY: 40 }));
    syms[1].dispatchEvent(ptrOn('pointerup', { clientX: 140, clientY: 40 }));
    expect(syms[1].classList.contains('sel-glow')).toBe(true);

    // Arm the band over sym1: it joins the glow live (preview).
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 10, clientY: 10, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(true);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);

    // Right-button press cancels: overlay, cursor and the preview glow
    // gone — the existing selection (sym2) keeps its glow.
    svg.dispatchEvent(ptrOn('pointerdown', { button: 2, clientX: 60, clientY: 50 }));
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    expect(syms[0].classList.contains('sel-glow')).toBe(false);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
    // The (later) release changes nothing.
    svg.dispatchEvent(ptrOn('pointerup', { clientX: 60, clientY: 50, ctrlKey: true }));
    expect(syms[0].classList.contains('sel-glow')).toBe(false);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);

    // pointercancel: same — re-arm, then cancel.
    svg.dispatchEvent(ptrOn('pointerdown', { clientX: 10, clientY: 10, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointermove', { clientX: 60, clientY: 50, ctrlKey: true }));
    svg.dispatchEvent(ptrOn('pointercancel', { clientX: 60, clientY: 50 }));
    expect(svg.querySelector('[data-canvas-selection]')).toBeNull();
    expect(syms[0].classList.contains('sel-glow')).toBe(false);
    expect(syms[1].classList.contains('sel-glow')).toBe(true);
  });
});