import { Component, Element, Host, Prop, Watch, h } from '@stencil/core';
import {
  RenderConfig,
  defaultConfig,
  renderSchematic,
  wirePoints,
} from '../../../render/render';
import { AsySymbol } from '../../../types/ast';
import { SimJob, SimulationResult } from '../../../types/sim';
import {
  DataFlag,
  dataFlagTextAnchor,
  evalDataFlag,
  formatDataFlagValue,
  parseDataFlags,
} from '../../../sim/dataflag';
import { formatOpReport } from '../../../sim/op-report';
import { hasTranDirective, netsFromAst } from '../../../sim/netlist';
import { PLOT_HEIGHT } from '../../../sim/plot';
import { ContextMenuItem } from '../ws-context-menu/ws-context-menu';
import { ResultPanZoomHandle, attachResultPanZoom } from './result-pan-zoom';

/**
 * Task 56: `<ws-context-menu>` host — the Stencil methods the panel uses
 * (docs „Context menu component (Task 56)"); the menu fires
 * `context-select` `{ id }` (the action lives with the consumer).
 */
type ContextMenuEl = HTMLElement & {
  openAt(x: number, y: number, items: ContextMenuItem[]): Promise<void>;
  close(): Promise<void>;
};

/**
 * Task 56 (docs „Result panel component (Task 56)"): reusable read-only
 * result tab panel, extracted from `buildResultPanel()` — the panel keeps
 * the **imperative render contract** (the content is built imperatively
 * into the shadow root, as before; no declarative restructure, task
 * scope). The consumer (`<app-root>`) renders `<ws-result-panel>` hosts
 * inside the `[data-result-panels]` container; the host keeps the class
 * `result-panel` + the attribute `data-result-panel` (value = job id) and
 * the `[hidden]` toggling stays with the app root — the `.result-panel`
 * host CSS rule stays in `app-root.css`.
 *
 * Data channels (the panel is built once, ws-canvas pattern — no
 * declarative re-render): `job`, `symbols`, `renderConfig` + the
 * resolved texts `plotHint`/`simOpPoint`/`warningsTitle`/`contextItems`
 * (the component has no i18n — same contract as `<ws-taskbar>`). A
 * language change re-syncs the text props (`applyLanguage()` — `data-
 * i18n` does not reach the panel shadow); the `@Watch` handlers apply
 * the new texts to the built content (headings, `<ws-plot>` `emptyText`
 * + forwarded `contextItems`) — no rebuild. The panel owns the `.tran`
 * net selection: a net click toggles `v(<net>)` → the filtered result
 * goes to the `<ws-plot>` `result` prop (`@Watch` → re-render); a
 * `plot-legend-click` removes the curve the same way.
 */
@Component({
  tag: 'ws-result-panel',
  styleUrl: 'ws-result-panel.css',
  shadow: true,
})
export class WsResultPanel {
  @Element() el!: HTMLElement;

  /** The finished job (id + result + netlist/snapshot) — read at build. */
  @Prop() job!: SimJob;
  /** Symbol map for the snapshot render (data channel; same type as the
   *  `<ws-canvas>` `symbols` prop). */
  @Prop() symbols!: Map<string, AsySymbol>;
  /** Render config (data channel). */
  @Prop() renderConfig: RenderConfig = defaultConfig;
  /** Placeholder for the empty plot (i18n `plotHint`, resolved). */
  @Prop() plotHint = '';
  /** Heading of the operating-point report (i18n `simOpPoint`, resolved). */
  @Prop() simOpPoint = '';
  /** Heading of the warnings section (i18n `simWarnings`, resolved). */
  @Prop() warningsTitle = '';
  /** Context menu entries (Task 56; resolved by the consumer — the
   *  component has no i18n; currently only „Zoom to fit view"). */
  @Prop() contextItems: ContextMenuItem[] = [];

  /** `.tran` plot host (`<ws-plot>` — props `result`/`height`/
   *  `emptyText`/`contextItems`, event `plot-legend-click`). */
  private plotHost: (HTMLElement & {
    result: SimulationResult | null;
    height: number;
    emptyText: string;
    contextItems: ContextMenuItem[];
  }) | null = null;
  /** The schematic svg (pan/zoom host; its height follows the divider). */
  private schematic: SVGSVGElement | null = null;
  /** Pan/zoom handle of the schematic (Task 56 — `resetView()` for the
   *  context menu „Zoom to fit view"). */
  private panZoom: ResultPanZoomHandle | null = null;
  /** The hosted context menu (right-click on the schematic). */
  private menuEl: ContextMenuEl | null = null;
  /** Report heading (`.op`) — language re-sync target. */
  private opReportHeading: HTMLElement | null = null;
  /** Warnings heading (shared) — language re-sync target. */
  private warningsHeading: HTMLElement | null = null;
  /** The `.tran` net selection (owned by the panel). */
  private selection: string[] = [];
  private built = false;

  /** Recomputes the filtered result and sets it on `<ws-plot>`
   *  (`@Watch` → plot re-render). */
  private setPlotResult(): void {
    if (this.plotHost === null) return;
    const result = this.job.result;
    if (result === undefined) return;
    this.plotHost.result = {
      ...result,
      waveforms: result.waveforms.filter((w) =>
        this.selection.some((net) => w.name === `v(${net})`)
      ),
    };
  }

  /** Language change (Task 56): the resolved text props arrive again —
   *  apply them to the built content (no rebuild; the read-only views
   *  stay). Before the build the props are simply read at build time. */
  @Watch('plotHint')
  @Watch('simOpPoint')
  @Watch('warningsTitle')
  @Watch('contextItems')
  onTextsChanged(): void {
    if (!this.built) return;
    if (this.opReportHeading !== null) {
      this.opReportHeading.textContent = this.simOpPoint;
    }
    if (this.warningsHeading !== null) {
      this.warningsHeading.textContent = this.warningsTitle;
    }
    if (this.plotHost !== null) {
      this.plotHost.emptyText = this.plotHint;
      // Forward to the plot's own context menu (data channel — read at
      // the next open).
      this.plotHost.contextItems = this.contextItems;
    }
  }

  /** Right-click on the schematic svg → the context menu (Task 56). The
   *  default is suppressed here; a right-button press that just
   *  canceled a running drag skips the menu (Task 57 interplay —
   *  `rightClickCancel()` is the one-shot flag, consumed on read). */
  private onSchematicContextMenu = (ev: Event): void => {
    ev.preventDefault();
    if (this.panZoom !== null && this.panZoom.rightClickCancel()) return;
    const menu = this.menuEl;
    if (menu === null) return;
    const pe = ev as MouseEvent;
    void menu.openAt(pe.clientX, pe.clientY, this.contextItems);
  };

  /** `context-select` from the hosted menu — the action lives with the
   *  consumer: `zoom-fit` resets the view (the menu closes itself on
   *  selection). */
  private onContextSelect = (ev: Event): void => {
    const id = (ev as CustomEvent<{ id: string }>).detail.id;
    if (id === 'zoom-fit') this.panZoom?.resetView();
  };

  /** Builds the panel content into the shadow root (once). Tolerant of
   *  a not-yet-set `job` / missing shadow root (data-channel pattern —
   *  the spec environment sets the props after the first load; then
   *  `@Watch('job')` triggers the build). */
  private buildContent(): void {
    if (this.built) return;
    const job = this.job;
    if (job === undefined) return;
    const root = this.el.shadowRoot;
    if (root === null) return;
    this.built = true;
    const ns = 'http://www.w3.org/2000/svg';
    const result = job.result;
    // Without a result the panel stays empty (app-root contract: the
    // panel is only opened for finished jobs — defensive).
    if (result === undefined) return;
    const isTran = hasTranDirective(job.netlist);
    const nets = netsFromAst(job.snapshot);

    // DATAFLAG label layer (shared by `.op`/`.tran`): one `<text>` per
    // flag; the value comes from the passed voltage lookup — `.op`:
    // last sample, `.tran`: t = 0 (operating point) sample, docs
    // "Result Display on the Schematic".
    const buildDataFlagLabels = (
      voltageAt: (net: string) => number | null
    ): SVGGElement => {
      const labelFor = (flag: DataFlag): string => {
        // `nameAtPoint`: a DATAFLAG in the middle of a wire segment
        // resolves to that segment's net (docs "Result Display on the
        // Schematic" → `$`-Auflösung).
        const net = nets.nameAtPoint(flag.x, flag.y);
        if (net === undefined) return '???';
        const voltage = voltageAt(net);
        if (voltage === null) return '???';
        const value = evalDataFlag(flag.expr, voltage);
        // Unit suffix (2026-12-06, user request): DATAFLAG values are
        // node voltages → ` V` behind the number (docs "Result Display
        // on the Schematic").
        return value === null ? '???' : `${formatDataFlagValue(value)} V`;
      };
      const labels = document.createElementNS(ns, 'g');
      labels.setAttribute('data-result-labels', '');
      for (const flag of parseDataFlags(job.snapshot.extras ?? [])) {
        const t = document.createElementNS(ns, 'text');
        t.setAttribute('x', String(flag.x));
        t.setAttribute('y', String(flag.y - 2));
        // Wire-direction anchor (docs "Result Display on the
        // Schematic"): wire only to the right → `end`, only left →
        // `start`, otherwise `middle`.
        t.setAttribute(
          'text-anchor',
          dataFlagTextAnchor(flag.x, flag.y, job.snapshot.wires)
        );
        t.setAttribute('fill', this.renderConfig.dataFlagColor);
        t.setAttribute('font-family', this.renderConfig.fontFamily);
        t.setAttribute('font-size', String(this.renderConfig.fontSize));
        t.setAttribute(
          'font-weight',
          this.renderConfig.fontBold ? 'bold' : 'normal'
        );
        t.textContent = labelFor(flag);
        labels.append(t);
      }
      return labels;
    };

    // --- `.tran`: plot section on top (filtered by the selection) -----
    // Task 55: the plot height (divider drag); the divider clamps it.
    let plotHeight = PLOT_HEIGHT;
    if (isTran) {
      this.plotHost = document.createElement('ws-plot') as HTMLElement & {
        result: SimulationResult | null;
        height: number;
        emptyText: string;
        contextItems: ContextMenuItem[];
      };
      // Placeholder for the empty plot (resolved text — the plot
      // component has no i18n) + the context menu entries (forwarded;
      // the plot hosts its own `<ws-context-menu>`).
      this.plotHost.emptyText = this.plotHint;
      this.plotHost.contextItems = this.contextItems;
      // Delegated legend click: removes the curve (= re-click of the
      // net in the schematic; docs „Read-only result viewer"). The
      // click works at any time — the Space-pan mode is removed
      // (2026-12-13 gesture model).
      this.plotHost.addEventListener('plot-legend-click', (ev: Event): void => {
        const curveName = (ev as CustomEvent<{ curve: string }>).detail.curve;
        const idx = this.selection.findIndex((net) => `v(${net})` === curveName);
        if (idx < 0) return;
        this.selection.splice(idx, 1);
        this.setPlotResult();
      });
      // Task 55 (user request 2026-12-13): draggable divider between
      // plot and schematic — dragging sets the `height` prop of the
      // `<ws-plot>` host (`@Watch` → plot re-render). The schematic
      // keeps its CSS flex sizing (no inline styles) — its height
      // follows the divider and the plan rescales (user report
      // 2026-12-13).
      const MIN_PLOT_HEIGHT = 100;
      // Mirrors the CSS `min-height` of `.result-schematic`.
      const SCHEMATIC_MIN_HEIGHT = 240;
      const divider = document.createElement('div');
      divider.classList.add('result-divider');
      divider.setAttribute('data-result-divider', '');
      divider.setAttribute('role', 'separator');
      divider.setAttribute('aria-orientation', 'horizontal');
      let dividerDragging = false;
      divider.addEventListener('pointerdown', (ev: Event): void => {
        const pe = ev as PointerEvent;
        if (pe.button !== 0) return;
        dividerDragging = true;
        if (typeof divider.setPointerCapture === 'function') {
          try {
            divider.setPointerCapture(pe.pointerId);
          } catch (_err) {
            // Capture refused → the drag still runs without capture.
          }
        }
        ev.preventDefault();
      });
      divider.addEventListener('pointermove', (ev: Event): void => {
        if (!dividerDragging) return;
        const pe = ev as PointerEvent;
        // No inline styles on the schematic: its CSS sizing
        // (`flex: 1 1 0`) makes its height follow the divider — the
        // plan rescales with the area (user report 2026-12-13).
        // Height = distance from the plot's top edge to the pointer;
        // the plot's top edge stays put (the panel does not scroll
        // mid-drag), so this is stable while the height grows. The plot
        // svg lives inside the `<ws-plot>` shadow root (Task 56).
        const svg = this.plotHost?.shadowRoot?.querySelector('svg');
        if (svg === null || svg === undefined) return;
        const plotRect = svg.getBoundingClientRect();
        const panelRect = this.el.getBoundingClientRect();
        const offsetTop = plotRect.top - panelRect.top;
        let height = Math.max(MIN_PLOT_HEIGHT, pe.clientY - plotRect.top);
        // Clamp to the panel: the schematic keeps its min-height. Only
        // with a layout (jsdom: clientHeight 0 → no upper clamp).
        if (this.el.clientHeight > 0) {
          const max = this.el.clientHeight - offsetTop - SCHEMATIC_MIN_HEIGHT;
          height = Math.max(MIN_PLOT_HEIGHT, Math.min(height, max));
        }
        if (height === plotHeight) return;
        plotHeight = height;
        if (this.plotHost !== null) this.plotHost.height = height;
      });
      const endDividerDrag = (): void => {
        dividerDragging = false;
      };
      divider.addEventListener('pointerup', endDividerDrag);
      divider.addEventListener('pointercancel', endDividerDrag);
      root.append(this.plotHost);
      root.append(divider);
      this.setPlotResult();
    }

    // --- Snapshot schematic (read-only; current symbol map) -----------
    this.schematic = document.createElementNS(ns, 'svg');
    this.schematic.classList.add('result-schematic');
    this.schematic.setAttribute('data-result-schematic', '');
    const viewport = renderSchematic(
      job.snapshot,
      this.schematic,
      this.symbols,
      this.renderConfig
    );
    // Task 53 follow-up (user request 2026-12-12): the result snapshot is
    // pan/zoomable (previously static — v1). Same gesture model + pure
    // math as `<ws-canvas>`; the transform lives on the viewport `<g>`, so
    // labels/hit targets/hints move with the plan. The 4 px threshold keeps
    // clicks on the hit targets (net wires / FLAG circles) working.
    // Task 56: the module moved into this folder and returns the handle
    // `{ detach, isDragging, rightClickCancel, resetView }`.
    this.panZoom = attachResultPanZoom(this.schematic, viewport);
    // Task 56: right-click on the schematic opens the context menu
    // (the default is suppressed; a right-press that canceled a running
    // drag skips it — Task 57 interplay).
    this.schematic.addEventListener('contextmenu', this.onSchematicContextMenu);

    // Transparent hit targets (wire lines + FLAG circles), shared by
    // both result kinds; the net name rides along in `data-net`.
    // `hoverable` (Task 55): the `.tran` targets carry the `result-hit`
    // class → hover brightening + `copy` cursor (CSS); the `.op`
    // targets (hover hints only) keep the default look.
    const buildHitTargets = (hoverable: boolean): SVGGElement => {
      const hits = document.createElementNS(ns, 'g');
      hits.setAttribute('data-result-hits', '');
      for (const w of job.snapshot.wires) {
        // Polyline hit target (follow-up 2026-12-13): a wire with
        // `via` elbows (symbol-drag rerouting) hits on every leg —
        // straight wires simply carry two points.
        const line = document.createElementNS(ns, 'polyline');
        line.setAttribute(
          'points',
          wirePoints(w).map((p) => `${p.x},${p.y}`).join(' ')
        );
        line.setAttribute('stroke', 'transparent');
        line.setAttribute('stroke-width', '10');
        line.setAttribute('fill', 'none');
        line.setAttribute('pointer-events', 'stroke');
        line.setAttribute('data-net', nets.nameAt(w.x1, w.y1));
        if (hoverable) line.classList.add('result-hit');
        hits.append(line);
      }
      for (const f of job.snapshot.flags) {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', String(f.x));
        c.setAttribute('cy', String(f.y));
        c.setAttribute('r', '8');
        c.setAttribute('fill', 'transparent');
        c.setAttribute('pointer-events', 'all');
        c.setAttribute('data-net', nets.nameAt(f.x, f.y));
        if (hoverable) c.classList.add('result-hit');
        hits.append(c);
      }
      return hits;
    };

    if (isTran) {
      // Net clicks toggle the `v(<net>)` curve in the plot (clicks
      // change only the display — the plan stays read-only).
      const hits = buildHitTargets(true);
      // DATAFLAG labels with the operating-point values (2026-12-13
      // user request): the t = 0 sample of a `.tran` run is the
      // pre-transient op solution (rgspice dumps t=0 first without
      // `uic`; `Tstart` gates output only). No t = 0 sample (`uic` or
      // `Tstart > 0`) → `???` (the op is not exported then).
      const voltageAtOp = (net: string): number | null => {
        if (result.times.length === 0 || result.times[0] !== 0) return null;
        for (const w of result.waveforms) {
          if (w.name === `v(${net})` && w.points.length > 0) {
            const sample = w.points[0];
            return Number.isFinite(sample) ? sample : null;
          }
        }
        return null;
      };
      // Whole-net hover highlight: hovering any target of a net
      // highlights ALL hit targets of that net. The overlays live in
      // their own layer below the hit targets (pointer-transparent)
      // so the hit area stays wide while the highlight itself is
      // thin and subtle. The layer is inside the viewport `<g>` and
      // moves with the plan.
      const netHighlight = document.createElementNS(ns, 'g');
      netHighlight.setAttribute('data-result-net-highlight', '');
      let hoveredNet: string | null = null;
      const setNetHighlight = (net: string | null): void => {
        if (net === hoveredNet) return;
        hoveredNet = net;
        netHighlight.textContent = '';
        if (net === null) return;
        for (const target of Array.from(hits.children)) {
          if (target.getAttribute('data-net') !== net) continue;
          if (target.tagName === 'polyline') {
            // Mirror the hit-target geometry (points, incl. elbows).
            const line = document.createElementNS(ns, 'polyline');
            line.setAttribute('points', target.getAttribute('points') ?? '');
            line.setAttribute('stroke', '#FFFFFF');
            line.setAttribute('stroke-opacity', '0.5');
            line.setAttribute('stroke-width', '3');
            line.setAttribute('stroke-linecap', 'round');
            line.setAttribute('pointer-events', 'none');
            netHighlight.append(line);
          } else {
            const circle = document.createElementNS(ns, 'circle');
            circle.setAttribute('cx', target.getAttribute('cx') ?? '');
            circle.setAttribute('cy', target.getAttribute('cy') ?? '');
            circle.setAttribute('r', '8');
            circle.setAttribute('fill', '#FFFFFF');
            circle.setAttribute('fill-opacity', '0.18');
            circle.setAttribute('pointer-events', 'none');
            netHighlight.append(circle);
          }
        }
      };
      hits.addEventListener('pointerover', (ev: Event): void => {
        const target = ev.target as Element | null;
        const net = target?.getAttribute?.('data-net');
        if (net === null || net === undefined || net === '') return;
        setNetHighlight(net);
      });
      hits.addEventListener('pointerout', (ev: Event): void => {
        // Moving between targets inside the layer keeps the highlight;
        // leaving the layer (related target outside or null) clears it.
        const related = (ev as MouseEvent).relatedTarget;
        if (related instanceof Node && hits.contains(related)) return;
        setNetHighlight(null);
      });
      hits.addEventListener('click', (ev: Event): void => {
        // The click toggles the curve at any time — the Space-pan mode
        // is removed (2026-12-13 gesture model).
        const target = ev.target as Element | null;
        const net = target?.getAttribute?.('data-net');
        if (net === null || net === undefined || net === '') return;
        const idx = this.selection.indexOf(net);
        if (idx >= 0) {
          this.selection.splice(idx, 1);
        } else {
          this.selection.push(net);
        }
        this.setPlotResult();
      });
      viewport.append(netHighlight);
      // Labels below the hit targets (same stacking as `.op` — the
      // click targets stay on top).
      viewport.append(buildDataFlagLabels(voltageAtOp));
      viewport.append(hits);
      // The wrapper fills the height remaining after the plot +
      // divider; the schematic svg flexes inside it, so its height
      // follows the divider (the plan rescales). `overflow: hidden`
      // only matters when the 240 px minimums no longer fit (the panel
      // scrolls then); docs „Read-only result viewer".
      const schematicArea = document.createElement('div');
      schematicArea.classList.add('result-schematic-area');
      schematicArea.append(this.schematic);
      root.append(schematicArea);
    } else {
      // --- `.op`: DATAFLAG labels (last time point) -------------------
      const voltageAt = (net: string): number | null => {
        for (const w of result.waveforms) {
          if (w.name === `v(${net})` && w.points.length > 0) {
            const sample = w.points[w.points.length - 1];
            return Number.isFinite(sample) ? sample : null;
          }
        }
        return null;
      };
      viewport.append(buildDataFlagLabels(voltageAt));
      root.append(this.schematic);

      // Hover hints: hit layer + per-panel hint div (net name + voltage
      // near the mouse, clamped to the panel; scroll-compensated).
      const hint = document.createElement('div');
      hint.classList.add('sim-hint');
      hint.hidden = true;
      hint.setAttribute('aria-hidden', 'true');
      const hits = buildHitTargets(false);
      hits.addEventListener('pointermove', (ev: Event): void => {
        // `pointermove` always carries coordinates; jsdom dispatches
        // MouseEvents.
        const pos = ev as MouseEvent;
        const target = ev.target as Element | null;
        const net = target?.getAttribute?.('data-net');
        if (net === null || net === undefined) {
          hint.hidden = true;
          return;
        }
        const voltage = voltageAt(net);
        // Only with a value (docs: no result → no hint). Currents are
        // reserved (rgspice follow-up) — deliberately only the voltage.
        if (voltage === null) {
          hint.hidden = true;
          return;
        }
        hint.textContent = '';
        const nameLine = document.createElement('span');
        nameLine.className = 'sim-hint-net';
        nameLine.textContent = net;
        const valueLine = document.createElement('span');
        valueLine.className = 'sim-hint-value';
        valueLine.textContent = `v(${net}) = ${voltage.toFixed(3)} V`;
        hint.append(nameLine, valueLine);
        hint.hidden = false;
        // Position near the mouse, clamped to the panel edges (the panel
        // scrolls — the hint is scroll-compensated).
        const rect = this.el.getBoundingClientRect();
        const x =
          Math.min(
            Math.max(pos.clientX - rect.left + 12, 4),
            Math.max(rect.width - hint.offsetWidth - 4, 4)
          ) + this.el.scrollLeft;
        const y =
          Math.min(
            Math.max(pos.clientY - rect.top + 12, 4),
            Math.max(rect.height - hint.offsetHeight - 4, 4)
          ) + this.el.scrollTop;
        hint.style.left = `${x}px`;
        hint.style.top = `${y}px`;
      });
      hits.addEventListener('pointerout', (): void => {
        hint.hidden = true;
      });
      viewport.append(hits);
      root.append(hint);

      // Operating-point report (moved from the old simulation dialog;
      // docs „Read-only result viewer").
      const reportSection = document.createElement('section');
      reportSection.classList.add('sim-report');
      const reportHeading = document.createElement('h3');
      reportHeading.setAttribute('data-i18n', 'simOpPoint');
      reportHeading.textContent = this.simOpPoint;
      // Language re-sync target (the resolved prop arrives again).
      this.opReportHeading = reportHeading;
      const pre = document.createElement('pre');
      pre.setAttribute('data-sim-report', '');
      pre.textContent = formatOpReport(result);
      reportSection.append(reportHeading, pre);
      root.append(reportSection);
    }

    // Warnings section (shared by `.op`/`.tran`).
    if (result.warnings.length > 0) {
      const warningsEl = document.createElement('section');
      warningsEl.classList.add('sim-warnings');
      warningsEl.setAttribute('data-sim-warnings', '');
      const heading = document.createElement('h3');
      heading.setAttribute('data-i18n', 'simWarnings');
      heading.textContent = this.warningsTitle;
      const list = document.createElement('ul');
      for (const warning of result.warnings) {
        const item = document.createElement('li');
        item.textContent = warning;
        list.append(item);
      }
      // Language re-sync target (the resolved prop arrives again).
      this.warningsHeading = heading;
      warningsEl.append(heading, list);
      root.append(warningsEl);
    }

    // Task 56: the hosted context menu (right-click on the schematic —
    // both result kinds carry one).
    this.menuEl = document.createElement('ws-context-menu') as ContextMenuEl;
    this.menuEl.addEventListener('context-select', this.onContextSelect);
    root.append(this.menuEl);
  }

  /** `job` arriving after the first load (spec environment — data
   *  channel): build the content then (idempotent; the read-only panel
   *  is not rebuilt once built). */
  @Watch('job')
  onJobChanged(): void {
    this.buildContent();
  }

  componentDidLoad(): void {
    this.buildContent();
  }

  componentWillUnmount(): void {
    // Task 56: the pan/zoom handle detaches the schematic gestures.
    this.panZoom?.detach();
    this.panZoom = null;
    // The schematic context-menu listener + the menu's own document
    // listeners go with the removed elements (the menu component's
    // `disconnectedCallback` removes them).
    this.schematic?.removeEventListener('contextmenu', this.onSchematicContextMenu);
    this.schematic = null;
  }

  render(): unknown {
    // The content is built imperatively into the shadow root
    // (`componentDidLoad` — imperative render contract, task scope).
    return <Host></Host>;
  }
}