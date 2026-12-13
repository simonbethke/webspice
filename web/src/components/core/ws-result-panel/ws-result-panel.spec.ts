import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { WsResultPanel } from './ws-result-panel';
import { WsPlot } from '../ws-plot/ws-plot';
import { WsContextMenu } from '../ws-context-menu/ws-context-menu';
import { formatOpReport } from '../../../sim/op-report';
import type { Schematic } from '../../../types/ast';
import type { SimJob, SimulationResult } from '../../../types/sim';

/**
 * Task 56 (docs „Required test cases" → „From Task 56"): unit tests for
 * the result panel — `.tran` structure (plot + divider + clip wrapper,
 * DOM order), `.op` content (labels/report/warnings, no divider), the
 * net-click/legend-click selection toggle, the divider drag clamps
 * (the plan height follows the divider — no inline styles on the
 * schematic), the whole-net hover highlight and
 * the context-menu wiring (schematic `zoom-fit` → initial view;
 * right-click during a drag = cancel, no menu — Task 57 interplay).
 */

/** Synthetic snapshot (same wires/flags as the app-root reference AST).
 *  Net `1`: FLAG (100, 120) on the wire (100,100)–(100,150); net `0`:
 *  FLAG (120, 200) on the wire (150,200)–(100,200); the wire
 *  (150,100)–(150,200) shares the endpoint (150,200) → net `0` (two
 *  segments — the whole-net highlight test needs ≥ 2). */
const SNAPSHOT: Schematic = {
  version: null,
  sheet: null,
  wires: [
    { x1: 100, y1: 100, x2: 100, y2: 150 },
    { x1: 150, y1: 100, x2: 150, y2: 200 },
    { x1: 150, y1: 200, x2: 100, y2: 200 },
  ],
  flags: [
    { x: 100, y: 120, name: '1' },
    { x: 120, y: 200, name: '0' },
  ],
  symbols: [],
  bustaps: [],
  texts: [],
  graphics: [],
};

/** `.tran` result (multi-sample; Task 47 contract: `times` per sample). */
const TRAN_RESULT: SimulationResult = {
  title: null,
  times: [0, 0.0005, 0.001],
  waveforms: [
    { name: 'v(1)', points: [5, 4.2, 2.501] },
    { name: 'v(0)', points: [0, 0, 0] },
  ],
  warnings: [],
};

/** `.op` result (one stamp; warnings + a DATAFLAG-driven label). */
const OP_RESULT: SimulationResult = {
  title: null,
  times: [0],
  waveforms: [
    { name: 'v(1)', points: [5.001] },
    { name: 'v(0)', points: [0] },
    { name: 'i(R1)', points: [0.005] },
    { name: 'i(V1)', points: [-0.005] },
  ],
  warnings: ['erste Warnung', 'zweite Warnung'],
};

function makeJob(kind: 'tran' | 'op'): SimJob {
  return {
    id: 'job-1',
    createdAt: 0,
    status: 'done',
    netlist:
      kind === 'tran'
        ? 'webspice\nV1 1 0 5\nR1 1 0 1k\n.tran 0 1m'
        : 'webspice\nV1 1 0 5\nR1 1 0 1k\n.op',
    snapshot:
      kind === 'op'
        ? {
            ...SNAPSHOT,
            // DATAFLAG on the FLAG (100, 120) of net `1` →
            // `round($*10)/10` = 50.01/10 = 5 → `5 V`.
            extras: ['DATAFLAG 100 120 "round($*10)/10"'],
          }
        : SNAPSHOT,
    result: kind === 'tran' ? TRAN_RESULT : OP_RESULT,
  };
}

/** Page with the panel host; props set after the first load (the
 *  `@Watch('job')` then builds the content — data-channel pattern). */
async function makePage(kind: 'tran' | 'op'): Promise<SpecPage> {
  const page = await newSpecPage({
    components: [WsResultPanel, WsPlot, WsContextMenu],
    html: `<ws-result-panel></ws-result-panel>`,
  });
  const el = page.root as HTMLElement & WsResultPanel;
  el.symbols = new Map();
  el.plotHint = 'Netz in der Skematik anklicken';
  el.simOpPoint = 'Operating Point';
  el.warningsTitle = 'Warnungen';
  el.contextItems = [{ id: 'zoom-fit', label: 'Zoom to fit view' }];
  el.job = makeJob(kind);
  await page.waitForChanges();
  return page;
}

/** Shadow root of the panel host (throws when missing). */
function shadowOf(page: SpecPage): ParentNode {
  const root = page.root!.shadowRoot;
  if (root === null) throw new Error('shadow root not found');
  return root;
}

/** `<ws-plot>` host inside the panel shadow. */
function plotHostOf(page: SpecPage): HTMLElement {
  const host = shadowOf(page).querySelector<HTMLElement>('ws-plot');
  if (host === null) throw new Error('ws-plot host not found');
  return host;
}

/** Plot svg inside the `<ws-plot>` shadow root. */
function plotSvgOf(page: SpecPage): SVGSVGElement {
  const root = plotHostOf(page).shadowRoot;
  if (root === null) throw new Error('ws-plot shadow root not found');
  const svg = root.querySelector<SVGSVGElement>('[data-result-plot]');
  if (svg === null) throw new Error('plot svg not found');
  return svg;
}

/** Fix `clientWidth`/`clientHeight` (jsdom returns 0). */
function fixSize(el: Element, width: number, height: number): void {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
}

/** Pointer event for `dispatchEvent` (jsdom: `Event` + custom fields). */
function pointerEvent(
  type: string,
  opts: { clientX?: number; clientY?: number; button?: number } = {}
): Event {
  return Object.assign(new Event(type, { bubbles: true }), {
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    button: opts.button ?? 0,
  });
}

/** Wheel event for `dispatchEvent` (jsdom: `Event` + custom fields). */
function wheelEvent(opts: {
  clientX?: number;
  clientY?: number;
  deltaY?: number;
}): Event {
  return Object.assign(
    new Event('wheel', { bubbles: true, cancelable: true }),
    {
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      deltaY: opts.deltaY ?? -100,
    }
  );
}

/** CTM `S` (client pixels per viewBox unit) with a working `inverse()`
 *  (jsdom has no `getScreenCTM`). */
function stubCtm(svg: SVGSVGElement, s: number): void {
  const ctm = {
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

describe('ws-result-panel', () => {
  it('`.tran` structure: shadow children in order — `<ws-plot>` + divider + clip wrapper (+ context menu)', async () => {
    const page = await makePage('tran');
    const children = Array.from(shadowOf(page).children);
    expect(children.map((c) => c.tagName)).toEqual([
      'WS-PLOT',
      'DIV',
      'DIV',
      'WS-CONTEXT-MENU',
    ]);
    // The divider carries the separator contract.
    const divider = children[1];
    expect(divider.getAttribute('data-result-divider')).toBe('');
    expect(divider.getAttribute('role')).toBe('separator');
    expect(divider.getAttribute('aria-orientation')).toBe('horizontal');
    // The clip wrapper holds the schematic svg.
    const area = children[2];
    expect(area.classList.contains('result-schematic-area')).toBe(true);
    expect(area.querySelector('[data-result-schematic]')).not.toBeNull();
    // The plot is empty (no selection yet) → the click hint.
    expect(plotSvgOf(page).querySelector('[data-plot-empty]')?.textContent).toBe(
      'Netz in der Skematik anklicken'
    );
  });

  it('`.op` content: DATAFLAG labels + report + warnings, no divider', async () => {
    const page = await makePage('op');
    const root = shadowOf(page);
    expect(root.querySelector('[data-result-divider]')).toBeNull();
    // Labels: net `1` at (100,120): v(1) = 5.001 → round(50.01)/10 = 5.
    const labels = root.querySelector('[data-result-labels]');
    expect(labels).not.toBeNull();
    expect(
      Array.from(labels!.querySelectorAll('text')).map((t) => t.textContent)
    ).toEqual(['5 V']);
    // Hit targets (no `result-hit` class in `.op`).
    const hits = root.querySelector('[data-result-hits]');
    expect(hits).not.toBeNull();
    expect(hits!.querySelector('.result-hit')).toBeNull();
    // Operating-point report (rgspice order, names capitalized).
    const pre = root.querySelector('[data-sim-report]');
    expect(pre?.textContent).toBe(formatOpReport(OP_RESULT));
    expect(pre?.closest('section')?.querySelector('h3')?.textContent).toBe(
      'Operating Point'
    );
    // Warnings (resolved title + list).
    const warnings = root.querySelector<HTMLElement>('[data-sim-warnings]');
    expect(warnings).not.toBeNull();
    expect(warnings!.querySelector('h3')?.textContent).toBe('Warnungen');
    expect(
      Array.from(warnings!.querySelectorAll('li')).map((li) => li.textContent)
    ).toEqual(['erste Warnung', 'zweite Warnung']);
    // No plot in `.op`.
    expect(root.querySelector('ws-plot')).toBeNull();
  });

  it('net click toggles `v(<net>)` in the plot; `plot-legend-click` removes it again', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const svg = plotSvgOf(page);
    const curves = (): string[] =>
      Array.from(svg.querySelectorAll('polyline[data-curve]')).map(
        (curve) => curve.getAttribute('data-curve') ?? ''
      );
    const clickNet = (net: string): void => {
      const target = root.querySelector(
        `[data-result-hits] [data-net="${net}"]`
      );
      if (target === null) throw new Error(`hit target for net ${net} not found`);
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    // Net click adds the curve.
    clickNet('1');
    expect(curves()).toEqual(['v(1)']);
    // A second net joins (shared y scale).
    clickNet('0');
    expect(curves()).toEqual(['v(1)', 'v(0)']);
    // Toggle: re-click removes the curve.
    clickNet('1');
    expect(curves()).toEqual(['v(0)']);
    // Legend click removes the curve (same toggle).
    const entry = svg.querySelector('[data-legend-entry][data-curve="v(0)"]');
    if (entry === null) throw new Error('legend entry v(0) not found');
    entry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(curves()).toEqual([]);
    // Last removal re-shows the click hint.
    expect(svg.querySelector('[data-plot-empty]')).not.toBeNull();
  });

  it('divider drag: re-renders the plot height, clamped (≥ 100 px, panel height − 240 px), pointerup ends', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const plot = plotSvgOf(page);
    const divider = root.querySelector('[data-result-divider]')!;
    // jsdom has no layout: the panel keeps a fake size (upper clamp),
    // the plot's top edge is 0 (jsdom rects are all zero).
    fixSize(page.root!, 800, 600);
    // Initial render: `PLOT_HEIGHT` (400).
    expect(plot.getAttribute('height')).toBe('400');
    divider.dispatchEvent(pointerEvent('pointerdown', { clientY: 400 }));
    // Drag to 300 px (below the panel limit) → new height.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 300 }));
    expect(plot.getAttribute('height')).toBe('300');
    // Below the minimum → clamped to 100 px.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 10 }));
    expect(plot.getAttribute('height')).toBe('100');
    // Above the panel limit (600 − 240 schematic min-height) → 360 px.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 500 }));
    expect(plot.getAttribute('height')).toBe('360');
    divider.dispatchEvent(pointerEvent('pointerup', { clientY: 360 }));
    // After pointerup the drag ended — further moves do nothing.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 200 }));
    expect(plot.getAttribute('height')).toBe('360');
  });

  it('divider drag applies no inline styles to the schematic (the plan height follows the divider via CSS)', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const divider = root.querySelector('[data-result-divider]')!;
    const svg = root.querySelector<SVGElement>('[data-result-schematic]')!;
    fixSize(page.root!, 800, 600);
    divider.dispatchEvent(pointerEvent('pointerdown', { clientY: 400 }));
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 300 }));
    // The plan height follows the divider: the schematic keeps its CSS
    // flex sizing (`flex: 1 1 0`) — no inline `flex`/`height` (a pinned
    // height would clip the plan when dragging down and leave an empty
    // band when dragging up).
    const style = (svg as unknown as { style: CSSStyleDeclaration }).style;
    expect(style.flex).toBe('');
    expect(style.height).toBe('');
  });

  it('hover highlights the whole net (one overlay per hit target of the net)', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const hits = root.querySelector('[data-result-hits]')!;
    const layer = root.querySelector('[data-result-net-highlight]')!;
    // Group the hit targets by net; net `0` has two wire segments + the
    // FLAG circle (the shared endpoint (150, 200)).
    const targets = Array.from(hits.children) as Element[];
    const byNet = new Map<string, Element[]>();
    for (const target of targets) {
      const net = target.getAttribute('data-net') ?? '';
      const group = byNet.get(net) ?? [];
      group.push(target);
      byNet.set(net, group);
    }
    let hoverTarget: Element | null = null;
    let hoverNet = '';
    for (const [net, group] of byNet) {
      const wires = group.filter((t) => t.tagName === 'polyline');
      if (wires.length >= 2) {
        hoverNet = net;
        hoverTarget = wires[0];
        break;
      }
    }
    expect(hoverTarget).not.toBeNull();
    const group = byNet.get(hoverNet)!;
    // Hover one segment → the whole net highlights (one overlay per
    // target; nothing for the other nets).
    hoverTarget.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(layer.children).toHaveLength(group.length);
    // Wire overlays mirror the hit-target geometry exactly.
    for (const wire of group.filter((t) => t.tagName === 'polyline')) {
      const overlay = Array.from(layer.children).find(
        (child) =>
          child.tagName === 'polyline' &&
          child.getAttribute('points') === wire.getAttribute('points')
      );
      expect(overlay).toBeDefined();
    }
    // Leaving the layer (related target outside) clears it.
    const outside = root.querySelector('[data-result-schematic]')!;
    hoverTarget.dispatchEvent(
      new MouseEvent('pointerout', { bubbles: true, relatedTarget: outside })
    );
    expect(layer.children).toHaveLength(0);
  });

  // --- Context menu (Task 56, docs „Required test cases") ------------------

  /** `contextmenu` event with coordinates (jsdom: `Event` + fields). */
  function contextMenuEvent(x: number, y: number): Event {
    return Object.assign(
      new Event('contextmenu', { bubbles: true, cancelable: true }),
      { clientX: x, clientY: y, button: 2 }
    );
  }

  it('schematic context menu: `zoom-fit` → initial view (k=1/tx=0/ty=0)', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const svg = root.querySelector<SVGSVGElement>('[data-result-schematic]')!;
    const viewport = svg.querySelector('.viewport')!;
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    // Wheel zoom + pan → a transformed view.
    svg.dispatchEvent(wheelEvent({ clientX: 100, clientY: 100, deltaY: -100 }));
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 110, clientY: 100 }));
    expect(viewport.getAttribute('transform')).not.toBe(
      'translate(0 0) scale(1)'
    );
    // Release the pan first (a right-press DURING the drag would
    // cancel it and suppress the menu — tested below).
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 110, clientY: 100 }));
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await page.waitForChanges();
    const menuHost = root.querySelector('ws-context-menu')!;
    expect(menuHost).not.toBeNull();
    const menu = menuHost.shadowRoot!.querySelector<HTMLElement>('.context-menu');
    expect(menu).not.toBeNull();
    expect(menu!.style.left).toBe('100px');
    expect(menu!.style.top).toBe('100px');
    expect(
      Array.from(menu!.querySelectorAll('button')).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view']);
    // Selecting `zoom-fit` → the pan/zoom handle resets the view
    // (k=1/tx=0/ty=0) and the menu closes (self, on selection).
    menu!.querySelector('button')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await page.waitForChanges();
    expect(viewport.getAttribute('transform')).toBe('translate(0 0) scale(1)');
    expect(menuHost.shadowRoot!.querySelector('.context-menu')).toBeNull();
  });

  it('right-click during a running drag = cancel, no menu (Task 57 interplay)', async () => {
    const page = await makePage('tran');
    const root = shadowOf(page);
    const svg = root.querySelector<SVGSVGElement>('[data-result-schematic]')!;
    svg.setAttribute('viewBox', '0 0 200 100');
    stubCtm(svg, 2);
    // Running pan (left button).
    svg.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 110, clientY: 100 }));
    // Right-button press cancels the drag (sets the one-shot flag).
    svg.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 110, clientY: 100, button: 2 })
    );
    // The upcoming `contextmenu` must NOT open the menu.
    svg.dispatchEvent(contextMenuEvent(110, 100));
    await page.waitForChanges();
    const menuHost = root.querySelector('ws-context-menu')!;
    expect(menuHost.shadowRoot!.querySelector('.context-menu')).toBeNull();
    // A later right-click WITHOUT a running drag opens the menu.
    svg.dispatchEvent(contextMenuEvent(100, 100));
    await page.waitForChanges();
    expect(
      menuHost.shadowRoot!.querySelector('.context-menu')
    ).not.toBeNull();
  });
});