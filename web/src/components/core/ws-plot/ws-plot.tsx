import { Component, Element, Host, Method, Prop, Watch, h } from '@stencil/core';
import { RenderConfig, defaultConfig } from '../../../render/render';
import {
  PLOT_HEIGHT,
  PLOT_WIDTH,
  PlotModel,
  PlotView,
  renderPlot,
} from '../../../sim/plot';
import type { SimulationResult } from '../../../types/sim';
import { ContextMenuItem } from '../ws-context-menu/ws-context-menu';
import { PlotGestureHandle, attachPlotGestures } from './plot-gestures';

/**
 * Task 56: `<ws-context-menu>` host — the Stencil methods the plot uses
 * (docs „Context menu component (Task 56)"); the menu fires
 * `context-select` `{ id }` (the action lives with the consumer).
 */
type ContextMenuEl = HTMLElement & {
  openAt(x: number, y: number, items: ContextMenuItem[]): Promise<void>;
  close(): Promise<void>;
};

/**
 * Task 56 (docs „Plot component (Task 56)"): reusable `.tran` plot host
 * for the read-only result tabs — the **ws-canvas pattern** (imperative
 * render contract, pure module unchanged): the shadow svg is rendered by
 * the pure `renderPlot()` (`sim/plot.ts`), the component owns the plot
 * view state and the gesture wiring (`plot-gestures.ts`, moved here).
 * The consumer passes the **filtered** result (only the selected
 * waveforms) via the `result` prop; the filtered result and the plot
 * height arrive as props (`@Watch` → re-render), a legend click leaves
 * via `plot-legend-click`. The component has no i18n (texts arrive
 * resolved — same contract as `<ws-taskbar>`).
 */
@Component({
  tag: 'ws-plot',
  styleUrl: 'ws-plot.css',
  shadow: true,
})
export class WsPlot {
  @Element() el!: HTMLElement;

  /** The (filtered) simulation result — `null` renders the empty
   *  placeholder (`emptyText`). `@Watch` → re-render. */
  @Prop() result: SimulationResult | null = null;
  /** Render config (data channel — read at the next render, no
   *  `@Watch`). */
  @Prop() renderConfig: RenderConfig = defaultConfig;
  /** Placeholder shown when nothing can be drawn (i18n `plotHint`,
   *  resolved by the consumer). */
  @Prop() emptyText = '';
  /** Plot height in px — set by the `<ws-result-panel>` divider drag.
   *  `@Watch` → re-render. */
  @Prop() height = PLOT_HEIGHT;

  /** Context menu entries (Task 56; resolved by the consumer — the
   *  component has no i18n; currently only „Zoom to fit view"). */
  @Prop() contextItems: ContextMenuItem[] = [];

  private svg: SVGSVGElement | null = null;
  /** The hosted context menu (right-click on the plot svg). */
  private menuEl: ContextMenuEl | null = null;
  /** The visible rectangle in RAW data coordinates (`null` = full
   *  range) — persists across result changes (per result tab). */
  private view: PlotView | null = null;
  private model: PlotModel | null = null;
  private gesture: PlotGestureHandle | null = null;
  private observer: ResizeObserver | null = null;
  private lastWidth = 0;

  /** Gesture host (Task 56): the view/model live in the component;
   *  `setView` re-renders with the new view. */
  private readonly gestureHost = {
    getView: (): PlotView | null => this.view,
    getModel: (): PlotModel | null => this.model,
    setView: (view: PlotView | null): void => {
      this.view = view;
      void this.requestRender();
    },
  };

  /** Prop changes (`result`, `emptyText`, `height`) re-render the
   *  plot. */
  @Watch('result')
  @Watch('emptyText')
  @Watch('height')
  onRenderPropsChanged(): void {
    this.requestRender();
  }

  /** Renders the plot into the shadow svg (pure `renderPlot`); width =
   *  the measured svg width with the `PLOT_WIDTH` fallback (no layout,
   *  e. g. jsdom). */
  @Method()
  async requestRender(): Promise<void> {
    const svg = this.svg;
    if (svg === null) return;
    const result = this.result ?? {
      title: null,
      times: [],
      waveforms: [],
      warnings: [],
    };
    const measured = svg.clientWidth;
    const width =
      Number.isFinite(measured) && measured > 0 ? measured : PLOT_WIDTH;
    this.model = renderPlot(
      result,
      svg,
      this.renderConfig,
      this.emptyText,
      width,
      this.height,
      this.view,
    );
  }

  /** Resets the view to the full data range (context menu „Zoom to fit
   *  view" — the same as the double-click reset). */
  @Method()
  async resetView(): Promise<void> {
    this.view = null;
    await this.requestRender();
  }

  /** Delegated legend click → `plot-legend-click` (the result panel
   *  toggles the curve off). The click works at any time (the
   *  Space-pan mode is removed — 2026-12-13 gesture model). */
  private onSvgClick = (ev: Event): void => {
    const target = ev.target as Element | null;
    const entry = target?.closest?.('[data-legend-entry]');
    const curveName = entry?.getAttribute('data-curve');
    if (curveName === null || curveName === undefined || curveName === '') {
      return;
    }
    this.el.dispatchEvent(
      new CustomEvent('plot-legend-click', {
        bubbles: true,
        composed: true,
        detail: { curve: curveName },
      })
    );
  };

  /** Right-click on the plot svg → the context menu (Task 56). The
   *  default is suppressed here; a right-button press that just
   *  canceled a running drag skips the menu (Task 57 interplay —
   *  `rightClickCancel()` is the one-shot flag, consumed on read). */
  private onContextMenu = (ev: Event): void => {
    ev.preventDefault();
    if (this.gesture !== null && this.gesture.rightClickCancel()) return;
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
    if (id === 'zoom-fit') void this.resetView();
  };

  componentDidLoad(): void {
    const svg = this.svg;
    if (svg === null) return;
    // 2026-12-13 (plot zoom/pan/units): rect-select zoom + wheel zoom +
    // pinch + double-click reset (moved with the component).
    this.gesture = attachPlotGestures(svg, this.gestureHost, this.renderConfig);
    svg.addEventListener('click', this.onSvgClick);
    svg.addEventListener('contextmenu', this.onContextMenu);
    // The context menu is created imperatively (ws-canvas pattern): a
    // declarative child would be recreated by re-renders (losing the
    // open menu).
    const menu = document.createElement('ws-context-menu') as ContextMenuEl;
    menu.addEventListener('context-select', this.onContextSelect);
    this.el.shadowRoot?.append(menu);
    this.menuEl = menu;
    // Task 53 follow-up: re-render the plot when the width changes
    // (window resize, tab switch). `ResizeObserver` is absent in jsdom →
    // guarded, the initial (fallback-width) render stays.
    if (typeof ResizeObserver === 'function') {
      this.lastWidth = svg.clientWidth;
      this.observer = new ResizeObserver(() => {
        const w = this.svg?.clientWidth ?? 0;
        if (w === this.lastWidth) return;
        this.lastWidth = w;
        void this.requestRender();
      });
      this.observer.observe(svg);
    }
    void this.requestRender();
  }

  componentWillUnmount(): void {
    this.gesture?.detach();
    this.gesture = null;
    this.observer?.disconnect();
    this.observer = null;
    this.svg?.removeEventListener('click', this.onSvgClick);
    this.svg?.removeEventListener('contextmenu', this.onContextMenu);
    this.menuEl?.removeEventListener('context-select', this.onContextSelect);
  }

  render(): unknown {
    return (
      <Host>
        <svg
          class="result-plot"
          data-result-plot=""
          ref={(el) => {
            this.svg = el as SVGSVGElement | null;
          }}
        ></svg>
      </Host>
    );
  }
}