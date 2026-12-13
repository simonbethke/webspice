import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { WsPlot } from './ws-plot';
import { ContextMenuItem, WsContextMenu } from '../ws-context-menu/ws-context-menu';
import type { SimulationResult } from '../../../types/sim';

/**
 * Task 56 (docs „Required test cases" → „From Task 56"): unit tests for
 * the plot host — render via the `result` prop (`emptyText` placeholder
 * when nothing is drawn), the `height` prop (`@Watch` → re-render), the
 * view persisting across result changes, the `plot-legend-click` event,
 * `resetView()` and the context-menu wiring (`contextmenu` opens the
 * menu with `contextItems`; `zoom-fit` resets the view; a right-click
 * during a running drag does not open the menu — Task 57 interplay).
 */

/** Synthetic result: `times`, one alternating voltage curve. */
function testResult(times: number[], name = 'v(1)'): SimulationResult {
  return {
    title: null,
    times,
    waveforms: [{ name, points: times.map((_, i) => (i % 2 === 0 ? 0 : 10)) }],
    warnings: [],
  };
}

/** Times 0…1e-3 s (11 samples) — the same span as the app-root tests. */
const TIMES = Array.from({ length: 11 }, (_, i) => i * 1e-4);

async function makePage(
  props: Partial<{
    result: SimulationResult | null;
    emptyText: string;
    height: number;
  }> = {}
): Promise<SpecPage> {
  const page = await newSpecPage({
    components: [WsPlot, WsContextMenu],
    html: `<ws-plot></ws-plot>`,
  });
  const el = page.root as HTMLElement & WsPlot;
  if (props.emptyText !== undefined) el.emptyText = props.emptyText;
  if (props.result !== undefined) el.result = props.result;
  if (props.height !== undefined) el.height = props.height;
  await page.waitForChanges();
  return page;
}

function plotSvg(page: SpecPage): SVGSVGElement {
  const root = page.root!.shadowRoot;
  if (root === null) throw new Error('shadow root not found');
  const svg = root.querySelector<SVGSVGElement>('[data-result-plot]');
  if (svg === null) throw new Error('plot svg not found');
  return svg;
}

/** Box stub 1:1 with the viewBox 720×400 (gesture math, same as
 *  `plot-gestures.spec.ts`). */
function stubGeometry(svg: SVGSVGElement): void {
  (svg as unknown as { getBoundingClientRect: () => unknown })
    .getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 720,
    height: 400,
    x: 0,
    y: 0,
    right: 720,
    bottom: 400,
  });
}

/** Pointer event for `dispatchEvent` (jsdom: `Event` + custom fields). */
function pointerEvent(
  type: string,
  opts: { clientX?: number; clientY?: number; button?: number; pointerId?: number } = {}
): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: opts.pointerId ?? 1,
  });
}

/** x tick texts (anchor `middle`) as `{ value, unit }`. */
function xTicks(svg: SVGSVGElement): Array<{ value: number; text: string }> {
  return Array.from(svg.querySelectorAll('[data-plot-labels] text'))
    .filter((t) => t.getAttribute('text-anchor') === 'middle')
    .map((t) => ({
      value: parseFloat(t.textContent ?? ''),
      text: t.textContent ?? '',
    }));
}

describe('ws-plot', () => {
  it('renders via the `result` prop: curves + legend entries', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const svg = plotSvg(page);
    expect(
      Array.from(svg.querySelectorAll('polyline[data-curve]')).map((c) =>
        c.getAttribute('data-curve')
      )
    ).toEqual(['v(1)']);
    expect(svg.querySelector('[data-legend-entry][data-curve="v(1)"]')).not.toBeNull();
  });

  it('`emptyText` placeholder when nothing can be drawn (null + empty result)', async () => {
    const page = await makePage({ emptyText: 'Netz in der Skematik anklicken' });
    const svg = plotSvg(page);
    // No result → placeholder with the resolved text.
    expect(svg.querySelector('[data-plot-empty]')?.textContent).toBe(
      'Netz in der Skematik anklicken'
    );
    // Empty waveforms → the same placeholder (no curves).
    const el = page.root as HTMLElement & WsPlot;
    el.result = testResult(TIMES);
    el.result = { title: null, times: TIMES, waveforms: [], warnings: [] };
    await page.waitForChanges();
    expect(svg.querySelectorAll('polyline[data-curve]')).toHaveLength(0);
    expect(svg.querySelector('[data-plot-empty]')?.textContent).toBe(
      'Netz in der Skematik anklicken'
    );
  });

  it('the `height` prop sets the svg height attribute (`@Watch` → re-render)', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const svg = plotSvg(page);
    // Default: PLOT_HEIGHT (400).
    expect(svg.getAttribute('height')).toBe('400');
    const el = page.root as HTMLElement & WsPlot;
    el.height = 300;
    await page.waitForChanges();
    expect(svg.getAttribute('height')).toBe('300');
  });

  it('the view persists across result changes (zoomed → new result stays zoomed); `resetView()` → full range', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const svg = plotSvg(page);
    stubGeometry(svg);
    // Rect zoom (middle button): press (164, 68) → drag to (400, 300)
    // → view ≈ raw 157…528 µs (the same geometry as the app-root test).
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 })
    );
    const zoomed = xTicks(svg);
    expect(zoomed.length).toBeGreaterThan(0);
    for (const tick of zoomed) {
      expect(tick.text).toMatch(/ µs$/);
    }
    // New result with a 10 ms span — the zoomed view (157…528 µs) stays:
    // the ticks keep the µs unit instead of jumping to the full range.
    const el = page.root as HTMLElement & WsPlot;
    el.result = testResult(Array.from({ length: 11 }, (_, i) => i * 1e-3));
    await page.waitForChanges();
    for (const tick of xTicks(svg)) {
      expect(tick.text).toMatch(/ µs$/);
    }
    // `resetView()` → the full data range (10 ms → the `ms` unit).
    await el.resetView();
    const full = xTicks(svg);
    expect(full.length).toBeGreaterThan(0);
    for (const tick of full) {
      expect(tick.text).toMatch(/ ms$/);
    }
  });

  it('a legend click fires `plot-legend-click` `{ curve }`', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const events: CustomEvent[] = [];
    page.root!.addEventListener('plot-legend-click', (ev) => {
      events.push(ev as CustomEvent);
    });
    const svg = plotSvg(page);
    const entry = svg.querySelector('[data-legend-entry][data-curve="v(1)"]');
    if (entry === null) throw new Error('legend entry not found');
    entry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ curve: 'v(1)' });;
  });

  // --- Context menu (Task 56, docs „Required test cases") ------------------

  /** The hosted `<ws-context-menu>` (null when missing). */
  function menuHostOf(page: SpecPage): HTMLElement | null {
    const root = page.root!.shadowRoot;
    if (root === null) return null;
    return root.querySelector('ws-context-menu');
  }

  /** `contextmenu` event with coordinates (jsdom: `Event` + fields). */
  function contextMenuEvent(x: number, y: number): Event {
    return Object.assign(
      new Event('contextmenu', { bubbles: true, cancelable: true }),
      { clientX: x, clientY: y, button: 2 }
    );
  }

  it('`contextmenu` opens the menu with `contextItems`; selecting `zoom-fit` resets the view + closes', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const el = page.root as HTMLElement &
      WsPlot & { contextItems: ContextMenuItem[] };
    el.contextItems = [{ id: 'zoom-fit', label: 'Zoom to fit view' }];
    await page.waitForChanges();
    const svg = plotSvg(page);
    stubGeometry(svg);
    // Zoom in first (rect zoom, middle button) → µs ticks.
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 })
    );
    svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 })
    );
    const zoomed = xTicks(svg);
    expect(zoomed.length).toBeGreaterThan(0);
    for (const tick of zoomed) {
      expect(tick.text).toMatch(/ µs$/);
    }
    // Right-click (without a running drag) → the menu opens with the
    // consumer's entries at the click position.
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await page.waitForChanges();
    const menuHost = menuHostOf(page);
    expect(menuHost).not.toBeNull();
    const menuRoot = menuHost!.shadowRoot;
    expect(menuRoot).not.toBeNull();
    const menu = menuRoot!.querySelector<HTMLElement>('.context-menu');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('100px');
    expect(menu!.style.top).toBe('100px');
    expect(
      Array.from(menu!.querySelectorAll('button')).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view']);
    // Selecting `zoom-fit` → the view resets (full-range ticks again)
    // and the menu closes (self, on selection).
    menu!.querySelector('button')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await page.waitForChanges();
    const full = xTicks(svg);
    expect(full.length).toBeGreaterThan(0);
    for (const tick of full) {
      expect(tick.text).toMatch(/ ms$/);
    }
    expect(menuRoot!.querySelector('.context-menu')).toBeNull();
  });

  it('a right-click during a running drag does NOT open the menu (Task 57 interplay)', async () => {
    const page = await makePage({ result: testResult(TIMES) });
    const el = page.root as HTMLElement &
      WsPlot & { contextItems: ContextMenuItem[] };
    el.contextItems = [{ id: 'zoom-fit', label: 'Zoom to fit view' }];
    await page.waitForChanges();
    const svg = plotSvg(page);
    stubGeometry(svg);
    // Running rect drag (middle button).
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 })
    );
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 200, clientY: 100, button: 1 })
    );
    // Right-button press cancels the drag (sets the one-shot flag).
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 200, clientY: 100, button: 2 })
    );
    // The upcoming `contextmenu` must NOT open the menu (cancel, not
    // menu); the flag is consumed on read.
    svg.dispatchEvent(contextMenuEvent(200, 100));
    await page.waitForChanges();
    const menuRoot = menuHostOf(page)?.shadowRoot;
    expect(menuRoot?.querySelector('.context-menu')).toBeNull();
    // A later right-click WITHOUT a running drag opens the menu.
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await page.waitForChanges();
    expect(menuRoot?.querySelector('.context-menu')).not.toBeNull();
  });
});