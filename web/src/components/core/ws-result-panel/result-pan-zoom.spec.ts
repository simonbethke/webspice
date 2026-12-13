/**
 * Specification for `attachResultPanZoom` (Task 53 follow-up; docs
 * „Read-only result viewer"): pan/zoom gestures for the result-tab
 * schematic SVG — the result-tab counterpart of `<ws-canvas>`, same
 * gesture model + pure math (`ws-canvas/viewport.ts`).
 *
 * jsdom has no `PointerEvent`/`WheelEvent` constructors, no layout and no
 * `getScreenCTM()`, so the tests dispatch plain `Event`s with the fields
 * the handlers read attached via `Object.assign` (same pattern as
 * `app-root.spec.ts`) and stub `getScreenCTM`. Assertions read the
 * `transform` attribute on the viewport `<g>`.
 */

import { attachResultPanZoom } from './result-pan-zoom';

/** Minimal SVG host + viewport `<g>` (what `renderSchematic` returns). */
function setup(): { svg: SVGSVGElement; viewport: SVGElement } {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const viewport = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  viewport.setAttribute('class', 'viewport');
  svg.appendChild(viewport);
  document.body.appendChild(svg);
  return { svg, viewport };
}

/** Pointer event for `dispatchEvent` (jsdom: `Event` + custom properties).
 *  Cancelable so the handlers' `preventDefault` is observable. */
function pointerEvent(
  type: string,
  opts: {
    button?: number;
    clientX?: number;
    clientY?: number;
    pointerId?: number;
  } = {}
): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: opts.pointerId ?? 1,
  });
}

/** Wheel event for `dispatchEvent` (jsdom: `Event` + custom properties). */
function wheelEvent(opts: {
  clientX?: number;
  clientY?: number;
  deltaY?: number;
}): Event {
  return Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), {
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    deltaY: opts.deltaY ?? -100,
  });
}

type CtmInverse = { a: number; b: number; c: number; d: number; e: number; f: number };
type StubCtm = CtmInverse & { inverse: () => CtmInverse };

/** Stub `getBoundingClientRect` (jsdom returns all-zero rects). */
function stubRect(
  el: Element,
  rect: { top: number; left: number; width: number; height: number }
): void {
  (el as unknown as { getBoundingClientRect: () => unknown })
    .getBoundingClientRect = () => rect;
}

/** CTM `S` (client pixels per viewBox unit) with a working `inverse()`. */
function stubCtm(svg: SVGSVGElement, s: number): void {
  const ctm: StubCtm = {
    a: s,
    b: 0,
    c: 0,
    d: s,
    e: 0,
    f: 0,
    inverse: () => ({ a: 1 / s, b: 0, c: 0, d: 1 / s, e: 0, f: 0 }),
  };
  (svg as unknown as { getScreenCTM: () => unknown }).getScreenCTM = () => ctm;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('attachResultPanZoom (result-tab schematic pan/zoom)', () => {
  it('wheel around the cursor: anchor invariant across k 1→1.25→1.5625', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    // Wheel at client (100,100) px = viewBox (50,50) (S=2): deltaY<0 ⇒ ×1.25.
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    // t' = r − (k1/k0)·(r−t) = 50 − 1.25·50 = −12.5.
    expect(viewport.getAttribute('transform')).toBe(
      'translate(-12.5 -12.5) scale(1.25)'
    );
    // Second step: invariant (50−t)/k stays 50 ⇒ t = −28.125, k = 1.5625.
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(viewport.getAttribute('transform')).toBe(
      'translate(-28.125 -28.125) scale(1.5625)'
    );
    // Wheel down (deltaY>0) zooms out.
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: 100 }));
    expect(viewport.getAttribute('transform')).toBe(
      'translate(-12.5 -12.5) scale(1.25)'
    );
  });

  it('drag pan: a move at/below the 4 px threshold does NOT pan; beyond it pans 1:1', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    // Below threshold (2.83 px < 4): no pan, no transform yet.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 102, clientY: 102 }));
    expect(viewport.getAttribute('transform')).toBeNull();
    // At threshold (4 px): pan arms; Δ = 4 px / S 2 = 2 viewBox units.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 104, clientY: 100 }));
    expect(viewport.getAttribute('transform')).toBe('translate(2 0) scale(1)');
    // Further move pans on (lastClient was the armed position).
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 114, clientY: 100 }));
    // Δ = 10 px / 2 = 5 more units ⇒ tx = 7.
    expect(viewport.getAttribute('transform')).toBe('translate(7 0) scale(1)');
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 114, clientY: 100 }));
  });

  it('a plain click (press + release in place) never pans — hit-target clicks survive', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    // A small move stays below the threshold (no pan, no capture).
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 101, clientY: 101 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 101, clientY: 101 }));
    // No transform was ever applied → the click reached the target below.
    expect(viewport.getAttribute('transform')).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('a right-button press does not start a pan (2026-12-13 gesture model)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 2, clientX: 0, clientY: 0 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 50, clientY: 50 })
    );
    expect(viewport.getAttribute('transform')).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('two-finger pinch: constant distance → k unchanged, midpoint shift is a 1:1 pan', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    // A @(80,0), B @(0,0) ⇒ distance 80 px, midpoint (40,0) px = (20,0) vb.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { pointerId: 1, clientX: 80, clientY: 0 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerdown', { pointerId: 2, clientX: 0, clientY: 0 })
    );
    // A moves along the arc around B to (0,80): distance stays 80 ⇒ k = 1;
    // midpoint shift (40,0)→(0,40) px is a 1:1 pan (Δ = (−20,+20) vb at S=2).
    svg.dispatchEvent(
      pointerEvent('pointermove', { pointerId: 1, clientX: 0, clientY: 80 })
    );
    expect(viewport.getAttribute('transform')).toBe('translate(-20 20) scale(1)');
  });

  it('two-finger pinch: spreading increases k (distance ratio)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    // A @(0,0), B @(50,0) ⇒ distance 50 px, midpoint (25,0) px = (12.5,0) vb.
    svg.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, clientX: 50, clientY: 0 }));
    // A moves to (−50,0): distance 100 px ⇒ k = 1·100/50 = 2. Midpoint
    // (25,0)→(0,0) px = (12.5,0)→(0,0) vb adds a 1:1 pan component.
    svg.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: -50, clientY: 0 }));
    const t = viewport.getAttribute('transform');
    expect(t).not.toBeNull();
    // k = 2: parse the transform to assert the scale.
    const m = /scale\(([\d.]+)\)/.exec(t ?? '');
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeCloseTo(2, 10);
  });

  it('plan grid (Task 54): `<defs>` + `<pattern>` + `rect.plan-grid` as the first children of the viewport `<g>`', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    // First two children: the `<defs>` (pattern) + the grid `<rect>`.
    const defs = viewport.firstElementChild;
    expect(defs?.tagName.toLowerCase()).toBe('defs');
    const pattern = defs?.querySelector('pattern');
    expect(pattern).not.toBeNull();
    expect(pattern!.getAttribute('patternUnits')).toBe('userSpaceOnUse');
    expect(pattern!.getAttribute('width')).toBe('50');
    expect(pattern!.getAttribute('height')).toBe('50');
    const line = pattern!.querySelector('path');
    expect(line!.getAttribute('stroke')).toBe('#38220E');
    expect(line!.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    const rect = viewport.children[1];
    expect(rect.getAttribute('class')).toBe('plan-grid');
    expect(rect.getAttribute('fill')).toBe(`url(#${pattern!.getAttribute('id')})`);
    // Grid bounds set from the fallback viewBox (jsdom: no layout →
    // `visibleViewBox` returns the set viewBox; 25 % margin per side).
    expect(rect.getAttribute('x')).toBe('-25');
    expect(rect.getAttribute('y')).toBe('-25');
    expect(rect.getAttribute('width')).toBe('150');
    expect(rect.getAttribute('height')).toBe('150');
  });

  it('plan grid (Task 54): unique `<pattern>` id per panel (shared shadow tree)', () => {
    const a = setup();
    const b = setup();
    attachResultPanZoom(a.svg, a.viewport);
    attachResultPanZoom(b.svg, b.viewport);
    const idA = a.svg.querySelector('pattern')?.getAttribute('id');
    const idB = b.svg.querySelector('pattern')?.getAttribute('id');
    expect(idA).not.toBeNull();
    expect(idB).not.toBeNull();
    expect(idA).not.toBe(idB);
  });

  it('plan grid (Task 54): bounds follow the transform (zoom + pan re-set the rect)', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    const rect = svg.querySelector('rect.plan-grid')!;
    // Wheel zoom at client (100,100) px = viewBox (50,50): k 1→1.25,
    // t = (−12.5, −12.5) ⇒ world region x0 = 10, w = 160 (+25 % margin).
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(rect.getAttribute('x')).toBe('-30');
    expect(rect.getAttribute('y')).toBe('-10');
    expect(rect.getAttribute('width')).toBe('240');
    expect(rect.getAttribute('height')).toBe('120');
    // Pan +10 px (S=2 ⇒ Δ = +5): tx = −12.5 + 5 = −7.5 ⇒ x0 = 6 ⇒
    // x = 6 − 40; the extent stays (the rect lives in the viewport `<g>`).
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 10, clientY: 0 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 10, clientY: 0 }));
    expect(rect.getAttribute('x')).toBe('-34');
    expect(rect.getAttribute('y')).toBe('-10');
    expect(rect.getAttribute('width')).toBe('240');
  });

  it('detach() removes the listeners (no further transform changes)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    const handle = attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(viewport.getAttribute('transform')).not.toBeNull();
    handle.detach();
    const before = viewport.getAttribute('transform');
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    expect(viewport.getAttribute('transform')).toBe(before);
  });

  // --- Middle-button rect zoom (2026-12-13 gesture model) -----------------

  it('middle-button rect drag: preventDefault, crosshair cursor from the first ≥ 1 px move, overlay while dragging', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    const down = pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 });
    svg.dispatchEvent(down);
    // No browser auto-scroll behind the plan.
    expect(down.defaultPrevented).toBe(true);
    // 1 px move: crosshair cursor, but not yet armed (no overlay).
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 21, clientY: 20 })
    );
    expect(svg.classList.contains('rect-drag')).toBe(true);
    expect(svg.querySelector('[data-result-selection]')).toBeNull();
    // Armed move (≥ 4 px): the overlay shows the RAW rect (press corner
    // → pointer, no aspect lock — 2026-12-13 follow-up).
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    const overlay = svg.querySelector('[data-result-selection]');
    expect(overlay).not.toBeNull();
    // Client (20,20)-(220,220) px = viewBox (10,10)-(110,110) (S=2):
    // raw 100×100 viewBox units.
    expect(Number(overlay!.getAttribute('x'))).toBeCloseTo(10, 6);
    expect(Number(overlay!.getAttribute('y'))).toBeCloseTo(10, 6);
    expect(Number(overlay!.getAttribute('width'))).toBeCloseTo(100, 6);
    expect(Number(overlay!.getAttribute('height'))).toBeCloseTo(100, 6);
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-result-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
  });

  it('rect release centers the rect: contain fit into the viewBox + rect world-center to the viewBox center', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 220, clientY: 220 })
    );
    // Raw rect viewBox (10,10)-(110,110) → world 100×100 (k = 1) →
    // k1 = min(200/100, 100/100) = 1; rect world-center (60, 60) →
    // viewBox center (100, 50): t = (100, 50) − 1·(60, 60) = (40, −10).
    expect(viewport.getAttribute('transform')).toBe('translate(40 -10) scale(1)');
  });

  it('rect release fits the VISIBLE viewBox (letterbox): a deviating element aspect enlarges the fit frame (2026-12-13 bugfix)', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 100 100');
    stubCtm(svg, 2);
    // Element 400×200 px (aspect 2:1) vs viewBox 1:1 → letterbox:
    // s = min(400/100, 200/100) = 2 ⇒ vis = 200×100 centered on (50,50)
    // = {x: −50, y: 0, w: 200, h: 100}.
    (svg as unknown as {
      getBoundingClientRect: () => { width: number; height: number };
    }).getBoundingClientRect = () => ({ width: 400, height: 200 });
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 120 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 220, clientY: 120 })
    );
    // Raw rect viewBox (10,10)-(110,60) → world 100×50. The raw-
    // viewBox fit (old, wrong frame) would give k1 = min(100/100,
    // 100/50) = 1; the visible fit gives k1 = min(200/100, 100/50) = 2.
    // Rect world-center (60, 35) → viewBox center (50, 50):
    // t = (50, 50) − 2·(60, 35) = (−70, −20).
    expect(viewport.getAttribute('transform')).toBe(
      'translate(-70 -20) scale(2)'
    );
  });

  it('rect release fits + centers the CLIPPED visible region when the svg sits in a shorter clip wrapper (2026-12-13 bugfix)', () => {
    // The `.tran` panel structure: if the schematic svg is ever taller
    // than its wrapper `.result-schematic-area` (defensive case, e.g. a
    // min-height overflow) — then the fit frame + centering target are
    // the wrapper ∩ svg region (the full-svg frame would put the rect
    // center into the hidden part).
    const { svg, viewport } = setup();
    const wrapper = document.createElement('div');
    wrapper.classList.add('result-schematic-area');
    document.body.appendChild(wrapper);
    wrapper.appendChild(svg);
    svg.setAttribute('viewBox', '0 0 100 100');
    stubCtm(svg, 2);
    // Svg 400×600 px at top 100, wrapper clips the top 150 px
    // (non-zero tops: the band height must come from the INTERSECTION,
    // not from absolute bottom coordinates).
    stubRect(svg, { top: 100, left: 0, width: 400, height: 600 });
    stubRect(wrapper, { top: 100, left: 0, width: 400, height: 150 });
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 120 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 220, clientY: 120 })
    );
    // Element scale s = min(400/100, 600/100) = 4 → visible viewBox
    // {x: 0, y: −25, w: 100, h: 150}; the clipped band (top 150 px)
    // = {x: 0, y: −25, w: 100, h: 37.5}. Raw rect viewBox (10,10)–
    // (110,60) → world 100×50 → k1 = min(100/100, 37.5/50) = 0.75
    // (the unclipped fit would give min(100/100, 150/50) = 1). Rect
    // world-center (60, 35) → clipped-region center (50, −6.25):
    // t = (50, −6.25) − 0.75·(60, 35) = (5, −32.5).
    expect(viewport.getAttribute('transform')).toBe(
      'translate(5 -32.5) scale(0.75)'
    );
  });

  it('a degenerate rect drag (one dimension 0) zooms nothing', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    // Purely horizontal drag (dy = 0) → the rect degenerates.
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 20 })
    );
    expect(svg.querySelector('[data-result-selection]')).toBeNull();
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 220, clientY: 20 })
    );
    expect(viewport.getAttribute('transform')).toBeNull();
  });

  it('right-click during a rect drag cancels it (overlay gone, release zooms nothing)', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 1, clientX: 20, clientY: 20 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-result-selection]')).not.toBeNull();
    // Right-button press cancels the running rect drag.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 2, clientX: 220, clientY: 220 })
    );
    expect(svg.querySelector('[data-result-selection]')).toBeNull();
    expect(svg.classList.contains('rect-drag')).toBe(false);
    // Further moves/releases belong to nothing more.
    svg.dispatchEvent(
      pointerEvent('pointermove', { button: 1, clientX: 240, clientY: 240 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { button: 1, clientX: 240, clientY: 240 })
    );
    expect(viewport.getAttribute('transform')).toBeNull();
  });

  it('right-click during a running pan drag ends it (no further transform changes)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 110, clientY: 100 }));
    expect(viewport.getAttribute('transform')).toBe('translate(5 0) scale(1)');
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 2, clientX: 110, clientY: 100 })
    );
    expect(svg.classList.contains('panning')).toBe(false);
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 120, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 120, clientY: 100 }));
    expect(viewport.getAttribute('transform')).toBe('translate(5 0) scale(1)');
  });

  // --- Space-pan removed ---------------------------------------------------

  it('no Space handling (2026-12-13 gesture model): keydown/keyup never add a space-pan class', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    const keydown = Object.assign(
      new Event('keydown', { bubbles: true, cancelable: true }),
      { key: ' ', code: 'Space', repeat: false }
    );
    document.dispatchEvent(keydown);
    expect(svg.classList.contains('space-pan')).toBe(false);
    document.dispatchEvent(new Event('keyup', { bubbles: true }));
    expect(svg.classList.contains('space-pan')).toBe(false);
    expect(viewport.getAttribute('transform')).toBeNull();
  });

  it('the `panning` class (grab cursor) lands on the first ≥ 1 px move, not on pointerdown; a plain click never sets it (Task 55)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    attachResultPanZoom(svg, viewport);
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    expect(svg.classList.contains('panning')).toBe(false);
    // 0.5 px: below the cursor threshold → still no class.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 100.5, clientY: 100 }));
    expect(svg.classList.contains('panning')).toBe(false);
    // 1 px: the class lands (grab cursor); the pan itself still needs
    // the 4 px threshold → no transform yet.
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 101, clientY: 100 }));
    expect(svg.classList.contains('panning')).toBe(true);
    expect(viewport.getAttribute('transform')).toBeNull();
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 101, clientY: 100 }));
    expect(svg.classList.contains('panning')).toBe(false);
  });

  // --- Handle contract (Task 56, docs „Required test cases") ----------------

  it('handle: `isDragging()` tracks the drag (false while idle)', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    const handle = attachResultPanZoom(svg, viewport);
    expect(handle.isDragging()).toBe(false);
    // A single left press arms the pan (the 4 px threshold only gates
    // the transform) — a drag is running from the press on.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    expect(handle.isDragging()).toBe(true);
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 100, clientY: 100 }));
    expect(handle.isDragging()).toBe(false);
  });

  it('handle: `rightClickCancel()` is one-shot after a canceling right-press', () => {
    const { svg, viewport } = setup();
    stubCtm(svg, 2);
    const handle = attachResultPanZoom(svg, viewport);
    // Left-drag (panning) → running drag.
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 110, clientY: 100 }));
    expect(handle.isDragging()).toBe(true);
    // Right-press during the drag cancels it and sets the one-shot flag.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 2, clientX: 110, clientY: 100 })
    );
    expect(handle.isDragging()).toBe(false);
    expect(handle.rightClickCancel()).toBe(true);
    // Consumed on read — a second read stays false.
    expect(handle.rightClickCancel()).toBe(false);
    // A right-press without a running drag does not set the flag.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { button: 2, clientX: 100, clientY: 100 })
    );
    expect(handle.rightClickCancel()).toBe(false);
  });

  it('handle: `resetView()` restores the initial transform (k=1/tx=0/ty=0)', () => {
    const { svg, viewport } = setup();
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    const handle = attachResultPanZoom(svg, viewport);
    // Wheel zoom + pan → a transformed view.
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 110, clientY: 100 }));
    expect(viewport.getAttribute('transform')).not.toBe(
      'translate(0 0) scale(1)'
    );
    handle.resetView();
    expect(viewport.getAttribute('transform')).toBe('translate(0 0) scale(1)');
  });
});