/**
 * SVG waveform plot for `.tran` results (Task 47; docs
 * „Behavior of `<app-root>`" → „Plot window (Task 47)").
 *
 * PURE module — same convention as `render.ts`: no browser globals beyond
 * the DOM creation (`document.createElementNS`, like `render.ts`) and no
 * state. **Every render value** (colors, font size) comes from the passed
 * `RenderConfig` (`plotColors`, `plotGridColor`, `plotAxisColor`,
 * `plotTextColor`, `plotFontSize`; docs „Render configuration") — nothing
 * is hardcoded here.
 *
 * Layout: x-axis = `SimulationResult.times` (time stamps), y-axis =
 * waveform values with a **shared** scale over all curves (min/max across
 * all waveforms, 5 % headroom). Tick steps are "nice" (1/2/5×10ⁿ).
 * Degenerate inputs never produce NaN/Infinity:
 * - no waveforms or ≤ 1 time point → placeholder text (`emptyText`),
 * - `min == max` on an axis → centered unit range (`±0.5`).
 */

import type { RenderConfig } from '../render/render';
import type { SimulationResult } from '../types/sim';
import { formatOpNumber } from './op-report';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Default plot size (px); the dialog card sizes around it. */
export const PLOT_WIDTH = 720;
export const PLOT_HEIGHT = 400;

/** One axis tick: value + formatted label (`formatOpNumber`). */
export interface PlotTick {
  value: number;
  label: string;
}

/** One waveform curve: name (legend), palette color, plotted points. */
export interface PlotCurve {
  name: string;
  color: string;
  /** Points in **data** coordinates (x = time, y = value). */
  points: Array<{ x: number; y: number }>;
}

/**
 * Pure plot model (no DOM): tick scales, curves with colors. `drawn =
 * false` → the caller shows the placeholder instead of a plot.
 */
export interface PlotModel {
  drawn: boolean;
  /** Time stamps (x-axis domain; empty when `drawn = false`). */
  times: number[];
  /** x-axis ticks (nice 1/2/5×10ⁿ steps, including the domain bounds). */
  xTicks: PlotTick[];
  /** y-axis ticks (shared scale over all curves). */
  yTicks: PlotTick[];
  /** x-axis domain actually used (after headroom / degenerate handling). */
  xMin: number;
  xMax: number;
  /** y-axis domain actually used (shared over all curves). */
  yMin: number;
  yMax: number;
  curves: PlotCurve[];
}

/**
 * Builds the plot model from a simulation result (Task 47).
 *
 * Curve colors cycle through `config.plotColors` (palette length ≥ 1
 * required; an empty palette falls back to the first entry repeated —
 * defensive, the default config always carries the palette).
 * Waveforms whose sample count does not match `times` contribute only the
 * common prefix of samples; non-finite samples are skipped.
 */
export function buildPlotModel(result: SimulationResult, config: RenderConfig): PlotModel {
  const times = Array.isArray(result.times) ? result.times.filter((t) => Number.isFinite(t)) : [];
  const waveforms = result.waveforms ?? [];
  const empty: PlotModel = {
    drawn: false,
    times: [],
    xTicks: [],
    yTicks: [],
    xMin: 0,
    xMax: 0,
    yMin: 0,
    yMax: 0,
    curves: [],
  };
  if (waveforms.length === 0 || times.length <= 1) return empty;

  // --- Curves (colors cycle through the palette) --------------------------
  const palette = config.plotColors.length > 0 ? config.plotColors : ['#FFA12E'];
  const curves: PlotCurve[] = [];
  let yMin = Infinity;
  let yMax = -Infinity;
  waveforms.forEach((waveform, index) => {
    const color = palette[index % palette.length];
    const n = Math.min(waveform.points.length, times.length);
    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < n; i += 1) {
      const v = waveform.points[i];
      if (!Number.isFinite(v)) continue;
      points.push({ x: times[i], y: v });
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
    curves.push({ name: waveform.name, color, points });
  });
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) return empty;

  // --- X domain (time stamps) ---------------------------------------------
  let xMin = times[0];
  let xMax = times[times.length - 1];
  if (!(xMax > xMin)) {
    // Degenerate: all stamps equal → centered unit range.
    xMin -= 0.5;
    xMax += 0.5;
  }

  // --- Y domain (shared scale, 5 % headroom) ------------------------------
  if (yMax === yMin) {
    yMin -= 0.5;
    yMax += 0.5;
  } else {
    const pad = (yMax - yMin) * 0.05;
    yMin -= pad;
    yMax += pad;
  }

  // Tick density: target ~10-12 ticks regardless of plot width (LTspice-like).
  // The tick STEP adapts to the time range, not the pixel width.
  // For short ranges (< 5ms), this gives fine-grained ticks (0.5ms, 1ms steps).
  const targetTickCount = 12;
  
  return {
    drawn: true,
    times,
    xTicks: niceTicks(xMin, xMax, targetTickCount),
    yTicks: niceTicks(yMin, yMax),
    xMin,
    xMax,
    yMin,
    yMax,
    curves,
  };
}

/**
 * "Nice" tick computation: the step is the smallest value from
 * {1, 2, 5}×10ⁿ that yields at most `targetCount + 1` ticks; the domain
 * is expanded to whole multiples of the step. Degenerate domains
 * (`max <= min`) return a single tick at `min` (defensive; the model
 * builder handles them before).
 */
export function niceTicks(min: number, max: number, targetCount = 6): PlotTick[] {
  if (!(max > min)) return [{ value: min, label: formatOpNumber(min) }];
  const rough = (max - min) / targetCount;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const frac = rough / magnitude;
  let niceFrac: number;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 5) niceFrac = 5;
  else niceFrac = 10;
  const step = niceFrac * magnitude;
  const first = Math.ceil(min / step) * step;
  const ticks: PlotTick[] = [];
  // Guard against float drift: at most 200 ticks (defensive upper bound).
  for (let v = first, count = 0; v <= max + step * 1e-9 && count <= 200; v += step, count += 1) {
    ticks.push({ value: v, label: formatOpNumber(v) });
  }
  return ticks;
}

/** Margins around the plot rectangle (px). */
export interface PlotMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Maps a data coordinate to SVG pixels (x: left→right, y: **inverted**,
 * SVG y grows downwards).
 */
export function plotMap(
  x: number,
  y: number,
  model: PlotModel,
  margins: PlotMargins,
  width: number,
  height: number,
): { x: number; y: number } {
  const plotW = width - margins.left - margins.right;
  const plotH = height - margins.top - margins.bottom;
  const sx = plotW / (model.xMax - model.xMin);
  const sy = plotH / (model.yMax - model.yMin);
  return {
    x: margins.left + (x - model.xMin) * sx,
    y: height - margins.bottom - (y - model.yMin) * sy,
  };
}

/**
 * Renders the plot into `host` (an `<svg>` element the caller creates and
 * positions). Replaces all host content. `emptyText` is the localized
 * placeholder shown when nothing can be drawn (docs „Plot window
 * (Task 47)"). Returns the built model (tests may inspect it).
 */
export function renderPlot(
  result: SimulationResult,
  host: SVGSVGElement,
  config: RenderConfig,
  emptyText: string,
  width = PLOT_WIDTH,
  height = PLOT_HEIGHT,
): PlotModel {
  while (host.firstChild !== null) host.removeChild(host.firstChild);
  host.setAttribute('width', String(width));
  host.setAttribute('height', String(height));
  host.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const model = buildPlotModel(result, config);
  if (!model.drawn) {
    const text = el('text', {
      x: String(width / 2),
      y: String(height / 2),
      fill: config.plotTextColor,
      'font-size': String(config.plotFontSize),
      'font-family': config.fontFamily,
      'text-anchor': 'middle',
      'data-plot-empty': '',
    });
    text.textContent = emptyText;
    host.appendChild(text);
    return model;
  }

  const fontSize = config.plotFontSize;
  const margins: PlotMargins = {
    left: 64,
    right: 20,
    top: fontSize + 18, // legend row above the plot rectangle
    bottom: 44, // x tick labels
  };
  const map = (x: number, y: number) => plotMap(x, y, model, margins, width, height);

  // --- Grid + axes ---------------------------------------------------------
  const grid = el('g', { 'data-plot-grid': '' });
  for (const tick of model.xTicks) {
    const p = map(tick.value, model.yMin);
    grid.appendChild(
      el('line', {
        x1: String(p.x),
        y1: String(margins.top),
        x2: String(p.x),
        y2: String(height - margins.bottom),
        stroke: config.plotGridColor,
        'stroke-width': '1',
      }),
    );
  }
  for (const tick of model.yTicks) {
    const p = map(model.xMin, tick.value);
    grid.appendChild(
      el('line', {
        x1: String(margins.left),
        y1: String(p.y),
        x2: String(width - margins.right),
        y2: String(p.y),
        stroke: config.plotGridColor,
        'stroke-width': '1',
      }),
    );
  }
  host.appendChild(grid);

  const axes = el('g', { 'data-plot-axes': '' });
  // Y axis (left edge) + X axis (bottom edge).
  axes.appendChild(
    el('line', {
      x1: String(margins.left),
      y1: String(margins.top),
      x2: String(margins.left),
      y2: String(height - margins.bottom),
      stroke: config.plotAxisColor,
      'stroke-width': '1',
    }),
  );
  axes.appendChild(
    el('line', {
      x1: String(margins.left),
      y1: String(height - margins.bottom),
      x2: String(width - margins.right),
      y2: String(height - margins.bottom),
      stroke: config.plotAxisColor,
      'stroke-width': '1',
    }),
  );
  host.appendChild(axes);

  // --- Tick labels ----------------------------------------------------------
  const labels = el('g', { 'data-plot-labels': '' });
  for (const tick of model.yTicks) {
    const p = map(model.xMin, tick.value);
    const text = el('text', {
      x: String(margins.left - 8),
      y: String(p.y + fontSize / 3),
      fill: config.plotTextColor,
      'font-size': String(fontSize),
      'font-family': config.fontFamily,
      'text-anchor': 'end',
    });
    text.textContent = tick.label;
    labels.appendChild(text);
  }
  for (const tick of model.xTicks) {
    const p = map(tick.value, model.yMin);
    const text = el('text', {
      x: String(p.x),
      y: String(height - margins.bottom + fontSize + 8),
      fill: config.plotTextColor,
      'font-size': String(fontSize),
      'font-family': config.fontFamily,
      'text-anchor': 'middle',
    });
    text.textContent = tick.label;
    labels.appendChild(text);
  }
  host.appendChild(labels);

  // --- Curves ----------------------------------------------------------------
  const curveGroup = el('g', { 'data-plot-curves': '' });
  for (const curve of model.curves) {
    if (curve.points.length === 0) continue;
    const coords = curve.points
      .map((pt) => {
        const p = map(pt.x, pt.y);
        return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
      })
      .join(' ');
    curveGroup.appendChild(
      el('polyline', {
        points: coords,
        fill: 'none',
        stroke: curve.color,
        'stroke-width': '1.5',
        'data-curve': curve.name,
      }),
    );
  }
  host.appendChild(curveGroup);

  // --- Legend (top row: color swatch + waveform name per curve) --------------
  // Each entry is a clickable `<g data-legend-entry data-curve>` (user
  // request 2026-12-12): the caller removes the curve on a click
  // (delegated listener in the app root; docs „Plot pane"). The
  // pointer cursor is an interaction affordance, not a render-config
  // value (docs „Render configuration").
  const legend = el('g', { 'data-plot-legend': '' });
  let lx = margins.left;
  const swatch = Math.max(8, fontSize * 0.8);
  const charWidth = fontSize * 0.55; // approximation — no DOM measurement
  for (const curve of model.curves) {
    const textWidth = curve.name.length * charWidth + 8;
    if (lx + swatch + 4 + textWidth > width - margins.right) break; // overflow → clipped
    const entry = el('g', {
      'data-legend-entry': '',
      'data-curve': curve.name,
      style: 'cursor: pointer',
    });
    entry.appendChild(
      el('rect', {
        x: String(lx),
        y: String(margins.top - fontSize - 10 + fontSize / 4),
        width: String(swatch),
        height: String(swatch),
        fill: curve.color,
      }),
    );
    const text = el('text', {
      x: String(lx + swatch + 4),
      y: String(margins.top - 6),
      fill: config.plotTextColor,
      'font-size': String(fontSize),
      'font-family': config.fontFamily,
    });
    text.textContent = curve.name;
    entry.appendChild(text);
    legend.appendChild(entry);
    lx += swatch + 4 + textWidth + 12;
  }
  host.appendChild(legend);

  return model;
}

/** SVG element factory (namespace like `render.ts`). */
function el(tag: string, attrs: Record<string, string>): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) e.setAttribute(key, value);
  return e;
}