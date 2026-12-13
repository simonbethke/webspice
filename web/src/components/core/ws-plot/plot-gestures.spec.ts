/**
 * Specification for `attachPlotGestures` (2026-12-13 user request:
 * "the user should have every possibility to zoom into the graph";
 * gesture-model follow-up the same day; docs „Behavior of
 * `<app-root>`" → „Plot in the result tab" → „Plot zoom/pan/units").
 * Counterpart of `result-pan-zoom.spec.ts`.
 *
 * Gesture model (unified with the schematic; raw-rect rule + uniform
 * wheel factor, 2026-12-13 follow-up): left-click + drag pans,
 * middle-click + drag rect-zooms (raw rect press→pointer, centered
 * release), mouse wheel / two-finger pinch zooms (one uniform factor
 * for both axes; zoom-out **unbounded** — the view may pass the data
 * range, y free), right-click cancels a running drag, double-click
 * resets. Space-pan is removed (no key listeners).
 *
 * jsdom has no `PointerEvent` constructor, no layout and no
 * `getScreenCTM()`, so the tests dispatch plain `Event`s with the
 * fields the handlers read attached via `Object.assign` (same pattern
 * as `result-pan-zoom.spec.ts`) and stub `getBoundingClientRect`. The
 * host re-renders through `setView` — the tests spy on the views.
 * Pointer capture is guarded (no-op in jsdom) — the capture calls are
 * not asserted here.
 */

import { defaultConfig } from '../../../render/render';
import { SimulationResult } from '../../../types/sim';
import { buildPlotModel, PlotModel, PlotView } from '../../../sim/plot';
import {
  attachPlotGestures,
  PlotGestureHandle,
  PlotGestureHost,
} from './plot-gestures';

/**
 * Synthetic result: times 0…1e-3 s (11 samples, step 1e-4), one voltage
 * curve with values 0/10 alternating → data y range [0, 10], 5 %
 * headroom → display domain y −0.5…10.5, x 0…1 (ms, rebased at 0).
 * `fullRange` = { x 0…1e-3, y −0.5…10.5 } (the grid-clip bound in the
 * app; the wheel/pinch zoom-out passes it unbounded).
 */
function testResult(): SimulationResult {
  const times = Array.from({ length: 11 }, (_, i) => i * 1e-4);
  return {
    title: null,
    times,
    waveforms: [
      { name: 'v(1)', points: times.map((_, i) => (i % 2 === 0 ? 0 : 10)) },
    ],
    warnings: [],
  };
}

/** Pointer event for `dispatchEvent` (jsdom: `Event` + custom fields).
 *  Cancelable so the handlers' `preventDefault` is observable. */
function pointerEvent(
  type: string,
  opts: {
    clientX?: number;
    clientY?: number;
    button?: number;
    pointerId?: number;
  } = {},
): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: opts.pointerId ?? 1,
  });
}

/** Wheel event for `dispatchEvent` (jsdom: `Event` + custom fields). */
function wheelEvent(
  opts: { deltaY?: number; deltaMode?: number; clientX?: number; clientY?: number } = {},
): Event {
  return Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), {
    deltaY: opts.deltaY ?? 0,
    deltaMode: opts.deltaMode ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
  });
}

interface SetupResult {
  svg: SVGSVGElement;
  views: Array<PlotView | null>;
  /** Task 56: the gesture handle (`detach`/`isDragging`/`rightClickCancel`). */
  handle: PlotGestureHandle;
}

/**
 * Plot svg (viewBox 720×400, box stubbed 1:1) + a host over
 * `testResult()`; every `setView` lands in `views` (the re-render
 * itself is covered by `plot.spec.ts` / `app-root.spec.ts`).
 * Geometry: plot rect x 64…700 (636 wide), y 28…356 (328 high),
 * aspect 636/328 ≈ 1.939.
 */
function setup(): SetupResult {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 720 400');
  (svg as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect =
    () => ({
      left: 0,
      top: 0,
      width: 720,
      height: 400,
      x: 0,
      y: 0,
      right: 720,
      bottom: 400,
    });
  document.body.appendChild(svg);
  const result = testResult();
  let view: PlotView | null = null;
  const views: Array<PlotView | null> = [];
  const host: PlotGestureHost = {
    getView: () => view,
    getModel: (): PlotModel | null =>
      buildPlotModel(result, defaultConfig, view ?? undefined),
    setView: (v: PlotView | null): void => {
      view = v;
      views.push(v);
    },
  };
  const handle = attachPlotGestures(svg, host, defaultConfig);
  return { svg, views, handle };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('attachPlotGestures (plot pan / rect zoom / wheel zoom / pinch / reset)', () => {
  // --- Pan (left-click + drag) --------------------------------------------

  it('left-drag pans: dragging right lowers xMin (content follows the pointer); panning cursor during the drag', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 363, clientY: 200 }));
    // Grabbing cursor from the first ≥ 1 px move (same rule as the schematic).
    expect(svg.classList.contains('panning')).toBe(true);
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 363, clientY: 200 }));
    expect(svg.classList.contains('panning')).toBe(false);
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // Full view: raw x 0…1e-3 (0…1 ms display). Dragging 63 px right
    // moves the window left: Δdisplay = −(63/636)·1 ms.
    expect(v.xMin).toBeCloseTo(-63 / 636 / 1e3, 6);
    expect(v.xMax).toBeCloseTo((1 - 63 / 636) / 1e3, 6);
    // y untouched (dy = 0).
    expect(v.yMin).toBeCloseTo(-0.5, 9);
    expect(v.yMax).toBeCloseTo(10.5, 9);
  });

  it('left-drag down raises yMin/yMax (the content follows the pointer; screen y is inverted against the data y)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    // Drag 82 px down (plot rect height 328, y span 11): dragging down
    // moves the window UP in data space — yMin/yMax rise.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 300, clientY: 282 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 300, clientY: 282 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.yMin).toBeCloseTo(-0.5 + (82 / 328) * 11, 6);
    expect(v.yMax).toBeCloseTo(10.5 + (82 / 328) * 11, 6);
    // x untouched (dx = 0).
    expect(v.xMin).toBeCloseTo(0, 9);
    expect(v.xMax).toBeCloseTo(1e-3, 9);
  });

  it('a drag below the 4 px threshold stays a click (no setView, no overlay)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 200, clientY: 200 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 202, clientY: 202 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 202, clientY: 202 }));
    expect(views).toHaveLength(0);
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
  });

  it('a drag starting on a legend entry is ignored (the legend click stays)', () => {
    const { svg, views } = setup();
    const entry = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    entry.setAttribute('data-legend-entry', '');
    svg.appendChild(entry);
    entry.dispatchEvent(pointerEvent('pointerdown', { clientX: 164, clientY: 68 }));
    entry.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300 }));
    entry.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300 }));
    expect(views).toHaveLength(0);
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
  });

  // --- Rect-select zoom (middle-click + drag, raw-rect rule) ---------------

  it('middle-button rect drag: preventDefault, crosshair cursor from the first ≥ 1 px move, RAW rect overlay while dragging, centered release', () => {
    const { svg, views } = setup();
    // Press at client (164, 68) = plot-rect top-left (64, 28) + (100, 40)
    // → display (100/636, 10.5 − 40/328·11); release at (400, 300).
    // Raw-rect rule (2026-12-13 follow-up): the overlay is the raw rect
    // press→pointer — dx = 236, dy = 232, no aspect lock, no clamping.
    const down = pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 });
    svg.dispatchEvent(down);
    // No browser auto-scroll behind the plot.
    expect(down.defaultPrevented).toBe(true);
    // 2 px move: crosshair cursor, but not yet armed (no overlay).
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 166, clientY: 68, button: 1 }));
    expect(svg.classList.contains('rect-drag')).toBe(true);
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
    // Armed move: the overlay shows the raw rect (press corner → pointer).
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 }));
    const overlay = svg.querySelector('[data-plot-selection]');
    expect(overlay).not.toBeNull();
    expect(Number(overlay!.getAttribute('x'))).toBeCloseTo(164, 6);
    expect(Number(overlay!.getAttribute('y'))).toBeCloseTo(68, 6);
    expect(Number(overlay!.getAttribute('width'))).toBeCloseTo(236, 6);
    expect(Number(overlay!.getAttribute('height'))).toBeCloseTo(232, 6);
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 }));
    // Removed on release; exactly one zoom.
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // Centered "cover" release: the rect's data range becomes the view
    // (x 100/636…336/636 ms, y from client 68…300 → 40…272 px fraction).
    expect(v.xMin).toBeCloseTo(100 / 636 / 1e3, 6);
    expect(v.xMax).toBeCloseTo(336 / 636 / 1e3, 6);
    expect(v.yMax).toBeCloseTo(10.5 - (40 / 328) * 11, 6);
    expect(v.yMin).toBeCloseTo(10.5 - (272 / 328) * 11, 6);
  });

  it('the raw rect spans press→pointer — all four drag directions', () => {
    // Four drag directions from the common press point (400, 200): the
    // overlay is always the raw rect between the press corner and the
    // pointer (no aspect lock, no dimension clamping).
    const cases: Array<{ to: { x: number; y: number }; x: number; y: number }> = [
      { to: { x: 300, y: 100 }, x: 300, y: 100 }, // up-left
      { to: { x: 500, y: 100 }, x: 400, y: 100 }, // up-right
      { to: { x: 500, y: 300 }, x: 400, y: 200 }, // down-right
      { to: { x: 300, y: 300 }, x: 300, y: 200 }, // down-left
    ];
    for (const c of cases) {
      const { svg } = setup();
      svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 200, button: 1 }));
      svg.dispatchEvent(
        pointerEvent('pointermove', { clientX: c.to.x, clientY: c.to.y, button: 1 }),
      );
      const overlay = svg.querySelector('[data-plot-selection]');
      expect(overlay).not.toBeNull();
      // Raw 100×100 rect between (400, 200) and the pointer.
      expect(Number(overlay!.getAttribute('x'))).toBeCloseTo(c.x, 6);
      expect(Number(overlay!.getAttribute('y'))).toBeCloseTo(c.y, 6);
      expect(Number(overlay!.getAttribute('width'))).toBeCloseTo(100, 6);
      expect(Number(overlay!.getAttribute('height'))).toBeCloseTo(100, 6);
      svg.dispatchEvent(
        pointerEvent('pointerup', { clientX: c.to.x, clientY: c.to.y, button: 1 }),
      );
      expect(svg.querySelector('[data-plot-selection]')).toBeNull();
    }
  });

  it('a degenerate drag (one dimension 0) zooms nothing (purely horizontal and purely vertical)', () => {
    const horizontal = setup();
    horizontal.svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 }),
    );
    // Purely horizontal drag (dy = 0) → the rect degenerates (h = 0).
    horizontal.svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 500, clientY: 68, button: 1 }),
    );
    expect(horizontal.svg.querySelector('[data-plot-selection]')).toBeNull();
    horizontal.svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 500, clientY: 68, button: 1 }),
    );
    expect(horizontal.views).toHaveLength(0);

    const vertical = setup();
    vertical.svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 }),
    );
    // Purely vertical drag (dx = 0) → the rect degenerates (w = 0).
    vertical.svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 164, clientY: 300, button: 1 }),
    );
    expect(vertical.svg.querySelector('[data-plot-selection]')).toBeNull();
    vertical.svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 164, clientY: 300, button: 1 }),
    );
    expect(vertical.views).toHaveLength(0);
  });

  it('the release view is safety-clamped to the full data range (press in an axis margin → extrapolated coordinates)', () => {
    const { svg, views } = setup();
    // Press at client (30, 200) — inside the y-axis strip (x < 64): the
    // extrapolated data x is negative (outside the data 0…1e-3) and must
    // be clamped. Raw rect to (400, 300): x 30…400, y 200…300 (client px).
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 30, clientY: 200, button: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // xMin clamped to the data edge (would be −34/636/1e3 unclamped).
    expect(v.xMin).toBeCloseTo(0, 12);
    expect(v.xMax).toBeCloseTo(336 / 636 / 1e3, 6);
    // y inside the data range (no clamp needed).
    expect(v.yMax).toBeCloseTo(10.5 - (172 / 328) * 11, 6);
    expect(v.yMin).toBeCloseTo(10.5 - (272 / 328) * 11, 6);
  });

  it('middle-drag starting on a legend entry still rect-zooms (not a legend action)', () => {
    const { svg, views } = setup();
    const entry = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    entry.setAttribute('data-legend-entry', '');
    svg.appendChild(entry);
    entry.dispatchEvent(pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 }));
    entry.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 }));
    entry.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 }));
    // The middle button is not a legend action — the rect zoom runs.
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMin).toBeCloseTo(100 / 636 / 1e3, 6);
    expect(v.xMax).toBeCloseTo(336 / 636 / 1e3, 6);
    expect(v.yMax).toBeCloseTo(10.5 - (40 / 328) * 11, 6);
    expect(v.yMin).toBeCloseTo(10.5 - (272 / 328) * 11, 6);
  });

  // --- Right-click cancel --------------------------------------------------

  it('right-click during a rect drag cancels it (overlay gone, release zooms nothing)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 }));
    expect(svg.querySelector('[data-plot-selection]')).not.toBeNull();
    // Right-button press cancels the running drag.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300, button: 2 }));
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
    // Further moves/releases belong to nothing more.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 450, clientY: 320 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 450, clientY: 320 }));
    expect(views).toHaveLength(0);
  });

  it('right-click during a running pan drag ends it (no further view updates)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 363, clientY: 200 }));
    expect(views).toHaveLength(1); // the armed pan set the view once
    // Right-button press cancels the running pan drag.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 363, clientY: 200, button: 2 }));
    expect(svg.classList.contains('panning')).toBe(false);
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 240 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 240 }));
    expect(views).toHaveLength(1); // no further view updates
  });

  it('right-button press without a running drag does nothing (no pan, no selection)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 2 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300 }));
    expect(views).toHaveLength(0);
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
  });

  // --- Two-finger pinch ----------------------------------------------------

  it('the second pointer starts the pinch (panning cursor); fingers apart zoom in (spans shrink)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 200, pointerId: 2 }));
    // A pinch is a drag — grab cursor from the start.
    expect(svg.classList.contains('panning')).toBe(true);
    // First move: reference only (no view).
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 200, clientY: 200, pointerId: 1 }),
    );
    expect(views).toHaveLength(0);
    // Second move: distance 300 → 400 (fingers apart) → zoom in.
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 100, clientY: 200, pointerId: 1 }),
    );
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMax - v.xMin).toBeLessThan(1e-3);
    expect(v.yMax - v.yMin).toBeLessThan(11);
    expect(svg.classList.contains('panning')).toBe(true);
  });

  it('pinch zoom-out is unbounded (the spans pass the data range); the midpoint shift pans 1:1', () => {
    const { svg, views } = setup();
    // Zoom in first (wheel, cursor-centered).
    svg.dispatchEvent(wheelEvent({ deltaY: -300, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(1);
    const zin = views[0]!;
    // Pinch: second pointer starts the pinch, a no-op move sets the
    // reference (distance 200, midpoint (400, 200)).
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 200, pointerId: 2 }));
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 300, clientY: 200, pointerId: 1 }),
    );
    // Move finger 1 to (400, 200): distance 200 → 100 (r = 0.5 → the
    // factor 2 applies **as-is** — zoom-out is unbounded): both spans
    // grow to exactly twice the zoomed-in span and pass the full data
    // range (the grid clip marks the boundary in the app). The midpoint
    // moved (400, 200) → (450, 200), so the view pans 50 px right on
    // top (the pan keeps the spans).
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 400, clientY: 200, pointerId: 1 }),
    );
    expect(views).toHaveLength(2);
    const v = views[1]!;
    expect(v.xMax - v.xMin).toBeCloseTo(2 * (zin.xMax - zin.xMin), 9);
    expect(v.yMax - v.yMin).toBeCloseTo(2 * (zin.yMax - zin.yMin), 6);
    // Passed the data range on both x sides and both y sides.
    expect(v.xMin).toBeLessThan(0);
    expect(v.xMax).toBeGreaterThan(1e-3);
    expect(v.yMin).toBeLessThan(-0.5);
    expect(v.yMax).toBeGreaterThan(10.5);
  });

  it('pinch zoom-out from the full range passes the data range (unbounded — no wall)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 200, pointerId: 2 }));
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 300, clientY: 200, pointerId: 1 }),
    );
    // Fingers together (requested factor 2) — applies as-is: both spans
    // grow to twice the full range; the midpoint shift (400, 200) →
    // (450, 200) pans on top (x moves, y stays — the anchor fraction
    // makes the y pan cancel out exactly).
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 400, clientY: 200, pointerId: 1 }),
    );
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMax - v.xMin).toBeCloseTo(2e-3, 9);
    expect(v.yMax - v.yMin).toBeCloseTo(22, 6);
    expect(v.xMin).toBeLessThan(0);
    expect(v.xMax).toBeGreaterThan(1e-3);
    expect(v.yMin).toBeLessThan(-0.5);
    expect(v.yMax).toBeGreaterThan(10.5);
  });

  it('lifting one finger ends the pinch — the survivor pans 1:1', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 200, pointerId: 2 }));
    // No-op move: pinch reference only.
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 300, clientY: 200, pointerId: 1 }),
    );
    // Lift finger 1 → the pinch ends, finger 2 keeps panning.
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 600, clientY: 200, pointerId: 2 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 600, clientY: 200, pointerId: 2 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // Survivor dragged 100 px right from its last position (500, 200):
    // the window moves 100/636 of the display span left.
    expect(v.xMin).toBeCloseTo(-100 / 636 / 1e3, 6);
    expect(v.xMax).toBeCloseTo((1 - 100 / 636) / 1e3, 6);
    expect(v.yMin).toBeCloseTo(-0.5, 9);
    expect(v.yMax).toBeCloseTo(10.5, 9);
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('a third pointer is ignored (the pinch runs on with the two fingers)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 200, pointerId: 2 }));
    // Third pointerdown during the pinch: ignored (not tracked).
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 600, clientY: 200, pointerId: 3 }));
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 350, clientY: 200, pointerId: 1 }),
    );
    // A move of the ignored pointer does nothing.
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 650, clientY: 200, pointerId: 3 }),
    );
    expect(views).toHaveLength(0);
    // The two-finger pinch still works: distance 150 → 250 (zoom in).
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 250, clientY: 200, pointerId: 1 }),
    );
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMax - v.xMin).toBeLessThan(1e-3);
  });

  // --- Mouse wheel ---------------------------------------------------------

  it('mouse wheel zooms centered on the cursor (up = in, down = out); preventDefault', () => {
    const { svg, views } = setup();
    // Cursor client (400, 200) = svg (400, 200) (box 1:1). Full view:
    // display x 0…1, y −0.5…10.5; plot rect x 64…700, y 28…356.
    // The cursor data point: x fraction 336/636, y fraction 156/328.
    const ax = 336 / 636 / 1e3; // raw seconds (xUnitScale 1e3, origin 0)
    const ay = -0.5 + (156 / 328) * 11;
    const up = wheelEvent({ deltaY: -100, clientX: 400, clientY: 200 });
    svg.dispatchEvent(up);
    // The page must not scroll.
    expect(up.defaultPrevented).toBe(true);
    expect(views).toHaveLength(1);
    const zin = views[0]!;
    // Zoom in: both spans shrink, the view no longer covers the full range.
    expect(zin.xMax - zin.xMin).toBeLessThan(1e-3);
    expect(zin.yMax - zin.yMin).toBeLessThan(11);
    // Cursor-centered: the cursor data point keeps its pixel fraction —
    // (anchor − newMin) / newSpan is unchanged (336/636 resp. 156/328).
    expect((ax - zin.xMin) / (zin.xMax - zin.xMin)).toBeCloseTo(336 / 636, 6);
    expect((ay - zin.yMin) / (zin.yMax - zin.yMin)).toBeCloseTo(156 / 328, 6);
    // Wheel down at the same spot: zoom out again — the uniform factor
    // exp(0.15) ≈ 1.162 applies as-is (zoom-out is unbounded) and the
    // cursor fractions hold exactly.
    const down = wheelEvent({ deltaY: 100, clientX: 400, clientY: 200 });
    svg.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(views).toHaveLength(2);
    const zout = views[1]!;
    expect(zout.xMax - zout.xMin).toBeGreaterThan(zin.xMax - zin.xMin);
    expect(zout.yMax - zout.yMin).toBeGreaterThan(zin.yMax - zin.yMin);
    expect((ax - zout.xMin) / (zout.xMax - zout.xMin)).toBeCloseTo(336 / 636, 6);
    expect((ay - zout.yMin) / (zout.yMax - zout.yMin)).toBeCloseTo(156 / 328, 6);
  });

  it('line/page delta modes normalize to pixels (3 lines ≡ 48 px)', () => {
    // 3 lines × 16 px/line ≡ 48 px: both wheels produce the same view.
    const first = setup();
    first.svg.dispatchEvent(wheelEvent({ deltaY: -48, deltaMode: 0, clientX: 400, clientY: 200 }));
    const second = setup();
    second.svg.dispatchEvent(wheelEvent({ deltaY: -3, deltaMode: 1, clientX: 400, clientY: 200 }));
    const a = first.views[0]!;
    const b = second.views[0]!;
    expect(b.xMin).toBeCloseTo(a.xMin, 12);
    expect(b.xMax).toBeCloseTo(a.xMax, 12);
    expect(b.yMin).toBeCloseTo(a.yMin, 12);
    expect(b.yMax).toBeCloseTo(a.yMax, 12);
  });

  it('zooming out from the full range passes the data range (unbounded — the wheel works at every zoom level)', () => {
    const { svg, views } = setup();
    // The view covers the full data range; the factor exp(0.15) ≈ 1.162
    // applies as-is — the view grows past the data on every side (the
    // grid clip marks the boundary in the app).
    svg.dispatchEvent(wheelEvent({ deltaY: 100, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMax - v.xMin).toBeGreaterThan(1e-3);
    expect(v.xMin).toBeLessThan(0);
    expect(v.xMax).toBeGreaterThan(1e-3);
    expect(v.yMin).toBeLessThan(-0.5);
    expect(v.yMax).toBeGreaterThan(10.5);
  });

  it('a big zoom-out applies the factor as-is (the view passes the data range, cursor-centered)', () => {
    const { svg, views } = setup();
    // Zoom in first (off-center anchor).
    svg.dispatchEvent(wheelEvent({ deltaY: -300, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(1);
    const zin = views[0]!;
    const ax = 336 / 636 / 1e3; // raw seconds (cursor anchor)
    // Big zoom out: the factor exp(0.9) ≈ 2.46 applies as-is — no limit,
    // no snap; the cursor data point keeps its pixel fraction.
    svg.dispatchEvent(wheelEvent({ deltaY: 600, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(2);
    const v = views[1]!;
    // Net span = exp(0.9) × the zoomed-in span (the factors compose).
    expect(v.xMax - v.xMin).toBeCloseTo(Math.exp(0.9) * (zin.xMax - zin.xMin), 9);
    expect((ax - v.xMin) / (v.xMax - v.xMin)).toBeCloseTo(336 / 636, 6);
  });

  it('plot-region wheel down: x AND y pass the data range (unbounded, y free)', () => {
    const { svg, views } = setup();
    // x-axis strip zoom-in at a different anchor (500, 380): x shrinks,
    // y untouched (full range).
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 500, clientY: 380 }));
    expect(views).toHaveLength(1);
    // Plot-region wheel down at (300, 200): the factor exp(0.9) ≈ 2.46
    // applies as-is — x grows past the data on both sides while y passes
    // the data range too (y free, 2026-12-13 user request).
    svg.dispatchEvent(wheelEvent({ deltaY: 600, clientX: 300, clientY: 200 }));
    expect(views).toHaveLength(2);
    const v = views[1]!;
    expect(v.xMin).toBeLessThan(0);
    expect(v.xMax).toBeGreaterThan(1e-3);
    expect(v.yMin).toBeLessThan(-0.5);
    expect(v.yMax).toBeGreaterThan(10.5);
  });

  it('wheel over the y-axis strip (left margin) scales only y (x untouched) and zooms y freely beyond the data', () => {
    const { svg, views } = setup();
    // Cursor client (30, 200): x < margins.left (64) → y-axis strip.
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 30, clientY: 200 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // x untouched (full raw range 0…1e-3 s).
    expect(v.xMin).toBeCloseTo(0, 12);
    expect(v.xMax).toBeCloseTo(1e-3, 12);
    // y anchored at the cursor data point; span shrunk by the factor.
    const factor = Math.exp(-100 * 0.0015);
    const ay = -0.5 + (156 / 328) * 11;
    expect(v.yMax - v.yMin).toBeCloseTo(11 * factor, 9);
    expect((ay - v.yMin) / (v.yMax - v.yMin)).toBeCloseTo(156 / 328, 6);
    // Free zoom-out (user exception): a big wheel-down grows y beyond
    // the data range — no clamp on this strip.
    svg.dispatchEvent(wheelEvent({ deltaY: 600, clientX: 30, clientY: 200 }));
    expect(views).toHaveLength(2);
    const v2 = views[1]!;
    expect(v2.yMin).toBeLessThan(-0.5);
    expect(v2.yMax).toBeGreaterThan(10.5);
    expect(v2.yMax - v2.yMin).toBeGreaterThan(11);
    // x still untouched.
    expect(v2.xMin).toBeCloseTo(0, 12);
    expect(v2.xMax).toBeCloseTo(1e-3, 12);
  });

  it('wheel over the x-axis strip (bottom margin) scales only x (y untouched), clamped to the full time width', () => {
    const { svg, views } = setup();
    // Cursor client (400, 380): y > height − margins.bottom (356) → x strip.
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 400, clientY: 380 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    // y untouched (full display range −0.5…10.5).
    expect(v.yMin).toBeCloseTo(-0.5, 12);
    expect(v.yMax).toBeCloseTo(10.5, 12);
    // x anchored at the cursor data point; span shrunk by the factor.
    const factor = Math.exp(-100 * 0.0015);
    const ax = 336 / 636 / 1e3; // raw seconds (xUnitScale 1e3, origin 0)
    expect(v.xMax - v.xMin).toBeCloseTo(1e-3 * factor, 12);
    expect((ax - v.xMin) / (v.xMax - v.xMin)).toBeCloseTo(336 / 636, 6);
    // A big zoom-out stays clamped to the full time width (no free
    // zoom-out on this strip) — from the full range it is a no-op.
    const second = setup();
    second.svg.dispatchEvent(wheelEvent({ deltaY: 600, clientX: 400, clientY: 380 }));
    expect(second.views).toHaveLength(0);
  });

  it('the bottom-left corner belongs to the y-axis strip (y only, free zoom-out)', () => {
    const { svg, views } = setup();
    // Cursor client (30, 380): in both margins — the y strip wins.
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 30, clientY: 380 }));
    expect(views).toHaveLength(1);
    const v = views[0]!;
    expect(v.xMin).toBeCloseTo(0, 12);
    expect(v.xMax).toBeCloseTo(1e-3, 12);
    expect(v.yMax - v.yMin).toBeLessThan(11);
    // Free zoom-out (y strip rule): the span grows beyond the data
    // range. The anchor (30, 380) lies BELOW the plot rect — its
    // extrapolated data point sits below the (already zoomed) view, so
    // the zoom-out moves the whole view away from the anchor: yMax
    // grows past the data max instead of yMin dropping below the data
    // min. The clamp freedom shows in the unclamped span.
    svg.dispatchEvent(wheelEvent({ deltaY: 600, clientX: 30, clientY: 380 }));
    expect(views).toHaveLength(2);
    const v2 = views[1]!;
    expect(v2.yMax - v2.yMin).toBeGreaterThan(11);
    expect(v2.yMax).toBeGreaterThan(10.5);
  });

  it('the wheel during a running drag is ignored (the drag owns the view)', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 363, clientY: 200 }));
    expect(views).toHaveLength(1); // the armed pan set the view once
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(1); // the wheel changed nothing
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 363, clientY: 200 }));
    expect(views).toHaveLength(1); // pan release never zooms
  });

  // --- Space-pan removed ---------------------------------------------------

  it('no Space handling: keydown/keyup never add a space-pan class and never change the view', () => {
    const { svg, views } = setup();
    const keydown = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), {
      key: ' ',
      code: 'Space',
      repeat: false,
    });
    const keyup = Object.assign(new Event('keyup', { bubbles: true, cancelable: true }), {
      key: ' ',
      code: 'Space',
    });
    document.dispatchEvent(keydown);
    expect(svg.classList.contains('space-pan')).toBe(false);
    document.dispatchEvent(keyup);
    expect(svg.classList.contains('space-pan')).toBe(false);
    expect(views).toHaveLength(0);
  });

  // --- Reset / detach ------------------------------------------------------

  it('double-click resets to the full range', () => {
    const { svg, views } = setup();
    svg.dispatchEvent(new Event('dblclick', { bubbles: true }));
    expect(views).toEqual([null]);
  });

  it('detach() removes the listeners (a later drag/wheel does nothing)', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 720 400');
    (svg as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect =
      () => ({ left: 0, top: 0, width: 720, height: 400, x: 0, y: 0, right: 720, bottom: 400 });
    document.body.appendChild(svg);
    const result = testResult();
    let view: PlotView | null = null;
    const views: Array<PlotView | null> = [];
    const host: PlotGestureHost = {
      getView: () => view,
      getModel: () => buildPlotModel(result, defaultConfig, view ?? undefined),
      setView: (v: PlotView | null): void => {
        view = v;
        views.push(v);
      },
    };
    const handle = attachPlotGestures(svg, host, defaultConfig);
    handle.detach();
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 164, clientY: 68 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 300 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 400, clientY: 300 }));
    svg.dispatchEvent(wheelEvent({ deltaY: -100, clientX: 400, clientY: 200 }));
    expect(views).toHaveLength(0);
    expect(svg.classList.contains('space-pan')).toBe(false);
    expect(svg.querySelector('[data-plot-selection]')).toBeNull();
  });

  // --- Handle contract (Task 56, docs „Required test cases") ----------------

  it('handle: `isDragging()` tracks the drag (false while idle)', () => {
    const { svg, handle } = setup();
    expect(handle.isDragging()).toBe(false);
    // A plain press (no move) is a click candidate, not a drag.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    expect(handle.isDragging()).toBe(true);
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 300, clientY: 200 }));
    expect(handle.isDragging()).toBe(false);
  });

  it('handle: `rightClickCancel()` is one-shot after a canceling right-press', () => {
    const { svg, handle } = setup();
    // Left-drag (armed) → running drag.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 320, clientY: 200 }));
    expect(handle.isDragging()).toBe(true);
    // Right-press during the drag cancels it and sets the one-shot flag.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 320, clientY: 200, button: 2 })
    );
    expect(handle.isDragging()).toBe(false);
    expect(handle.rightClickCancel()).toBe(true);
    // Consumed on read — a second read stays false.
    expect(handle.rightClickCancel()).toBe(false);
    // A right-press without a running drag does not set the flag.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 300, clientY: 200, button: 2 })
    );
    expect(handle.rightClickCancel()).toBe(false);
  });
});