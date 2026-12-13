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
    components: [WsCanvas],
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
    (
      svg as unknown as {
        getScreenCTM: () => { a: number; b: number; c: number; d: number; e: number; f: number };
      }
    ).getScreenCTM = () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });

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