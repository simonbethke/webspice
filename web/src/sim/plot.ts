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
 *
 * Zoom/units (2026-12-13 user request; docs „Plot in the result tab" →
 * „Plot zoom/pan/units"): the time stamps are **rebased to 0** at the
 * first entry (`xOrigin`) and scaled to the unit matching the **visible**
 * time span (`pickTimeUnit`), so the 4.995 s…5 s graph reads 0.0 ms …
 * 5.0 ms; an optional `PlotView` (raw data coordinates) zooms both axes —
 * ticks are recomputed over the visible range, curve points are clipped
 * to it (the visible pieces become separate **chunks**, each drawn as its
 * own `<polyline>` — no line across a clipped gap). The unit stands after
 * **every tick number** (2026-12-13 follow-up — no standalone axis
 * labels): y ticks get `V` (all-voltage curves) / `A` (all-current) /
 * none (mixed), x ticks the time unit of the visible span. The y unit
  * carries a magnitude prefix like the x unit (`pickValueUnit`: `mV`
  * for a ±5 mV band — tick positions stay raw, only the tick numbers
  * are scaled at render time via `yUnitScale`).
 * `plotPixelToData` maps client pixels back to display coordinates (the
 * gesture module needs it for rect-select/wheel zoom).
 */

import type { RenderConfig } from '../render/render';
import type { SimulationResult } from '../types/sim';
import { formatOpNumber } from './op-report';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Module counter for the grid clipPath id (2026-12-13 follow-up) —
 * several plots can live in one document, so every `<clipPath>` gets a
 * unique id (pattern like `gridSeq` in `result-pan-zoom.ts`).
 */
let gridClipSeq = 0;

/**
 * Visible rectangle of a zoomed plot, **raw data coordinates** (seconds
 * + waveform units — not display coordinates): the gesture module works
 * on the raw domain so the view survives unit changes and re-renders.
 * `null` (no view) = the full data range.
 */
export interface PlotView {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/** Time unit for the x-axis label: display scale + short label. */
export interface TimeUnit {
  scale: number;
  label: string;
}

/** Value unit for the y-axis label: display scale + short label
 *  (same shape as `TimeUnit`; the base is `V` or `A`). */
export interface ValueUnit {
  scale: number;
  label: string;
}

/**
 * Unit matching a time span (seconds), powers of 1000 (LTspice-like):
 * ≥ 1 s → `s`, ≥ 1 ms → `ms`, ≥ 1 µs → `µs`, ≥ 1 ns → `ns`, else `ps`.
 * Non-positive/non-finite spans fall back to `s` (no NaN). The thresholds
 * carry a relative tolerance (1e-9) so float noise in the span
 * (e. g. `4.997 - 4.996 = 0.0009999999999994458`) does not flip the
 * unit at the boundary.
 */
export function pickTimeUnit(spanSeconds: number): TimeUnit {
  if (!Number.isFinite(spanSeconds) || spanSeconds <= 0) {
    return { scale: 1, label: 's' };
  }
  const TOL = 1e-9;
  if (spanSeconds >= 1 * (1 - TOL)) return { scale: 1, label: 's' };
  if (spanSeconds >= 1e-3 * (1 - TOL)) return { scale: 1e3, label: 'ms' };
  if (spanSeconds >= 1e-6 * (1 - TOL)) return { scale: 1e6, label: 'µs' };
  if (spanSeconds >= 1e-9 * (1 - TOL)) return { scale: 1e9, label: 'ns' };
  return { scale: 1e12, label: 'ps' };
}

/**
 * Unit matching a **value magnitude** (y-axis), powers of 1000 with the
 * base label as prefix (`V` → `V`/`mV`/`µV`/`nV`/`pV`, `A` →
 * `A`/`mA`/`µA`/`nA`/`pA`). Same selection rule and tolerance as
 * `pickTimeUnit`; non-positive/non-finite magnitudes fall back to the
 * base label with scale 1 (no scaling, no NaN).
 */
export function pickValueUnit(base: string, magnitude: number): ValueUnit {
  if (!Number.isFinite(magnitude) || magnitude <= 0) {
    return { scale: 1, label: base };
  }
  const TOL = 1e-9;
  if (magnitude >= 1 * (1 - TOL)) return { scale: 1, label: base };
  if (magnitude >= 1e-3 * (1 - TOL)) return { scale: 1e3, label: `m${base}` };
  if (magnitude >= 1e-6 * (1 - TOL)) return { scale: 1e6, label: `µ${base}` };
  if (magnitude >= 1e-9 * (1 - TOL)) return { scale: 1e9, label: `n${base}` };
  return { scale: 1e12, label: `p${base}` };
}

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
  /**
   * Points in **display** coordinates, grouped into **chunks**: each
   * chunk is one contiguous visible polyline segment. A curve clipped
   * by the view splits into several chunks — the gaps are never
   * connected (each chunk is drawn as its own `<polyline>`); without a
   * view the curve is a single chunk.
   */
  points: Array<Array<{ x: number; y: number }>>;
}

/**
 * Pure plot model (no DOM): tick scales, curves with colors. `drawn =
 * false` → the caller shows the placeholder instead of a plot.
 *
 * Coordinates: `xMin`/`xMax` and the curve points are in **display**
 * coordinates — x = (raw time − `xOrigin`) × `xUnitScale` (rebased +
 * unit-scaled, see `pickTimeUnit`), y = the waveform values. The raw
 * domain stays available via `times` + `xOrigin` (the gesture module
 * maps back with `raw = display / xUnitScale + xOrigin`).
 */
export interface PlotModel {
  drawn: boolean;
  /** Time stamps, raw seconds (x-axis domain; empty when `drawn = false`). */
  times: number[];
  /** x-axis ticks (nice 1/2/5×10ⁿ steps over the **visible** range). */
  xTicks: PlotTick[];
  /** y-axis ticks (shared scale over all curves). */
  yTicks: PlotTick[];
  /** x-axis display domain actually used (visible range, rebased). */
  xMin: number;
  xMax: number;
  /** y-axis display domain actually used (shared over all curves). */
  yMin: number;
  yMax: number;
  /** Full data range in raw coordinates (incl. the 5 % y headroom and the
   * degenerate ±0.5 handling) — the clamp target for the wheel zoom-out
   * (2026-12-13; docs „Plot zoom/pan/units"). */
  fullRange: { xMin: number; xMax: number; yMin: number; yMax: number };
  /** Raw time the x-axis is rebased at (first `times` entry). */
  xOrigin: number;
  /** Display scale of the x unit (×`xUnitScale` per raw second). */
  xUnitScale: number;
  /** Short x-axis unit label (`s`/`ms`/`µs`/`ns`/`ps`). */
  xUnitLabel: string;
  /** Short y-axis unit label (`V`/`A`/`mV`/`mA`/…), `null` when mixed. */
  yUnitLabel: string | null;
  /** Display scale of the y unit (×`yUnitScale` per raw waveform value;
   *  1 for mixed curves — the render scales the y tick numbers with it). */
  yUnitScale: number;
  curves: PlotCurve[];
}

/**
 * Builds the plot model from a simulation result (Task 47; zoom/units
 * 2026-12-13, docs „Plot in the result tab" → „Plot zoom/pan/units").
 *
 * Curve colors cycle through `config.plotColors` (palette length ≥ 1
 * required; an empty palette falls back to the first entry repeated —
 * defensive, the default config always carries the palette).
 * Waveforms whose sample count does not match `times` contribute only the
 * common prefix of samples; non-finite samples are skipped.
 *
 * `view` (optional): visible rectangle in **raw** data coordinates
 * (seconds + waveform values). Invalid views (non-finite, empty/inverted
 * span) fall back to the full range. With a view: ticks are recomputed
 * over the visible range, the time unit matches the visible span, and
 * curve points are clipped to the rectangle.
 */
export function buildPlotModel(
  result: SimulationResult,
  config: RenderConfig,
  view?: PlotView | null,
): PlotModel {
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
    fullRange: { xMin: 0, xMax: 0, yMin: 0, yMax: 0 },
    xOrigin: 0,
    xUnitScale: 1,
    xUnitLabel: 's',
    yUnitLabel: null,
    yUnitScale: 1,
    curves: [],
  };
  if (waveforms.length === 0 || times.length <= 1) return empty;

  // --- Curves (colors cycle through the palette) --------------------------
  const palette = config.plotColors.length > 0 ? config.plotColors : ['#FFA12E'];
  // Intermediate curves carry the RAW (time-based) points — flat; the
  // display model (`PlotCurve`) gets the chunked points below.
  const curves: Array<{ name: string; color: string; points: Array<{ x: number; y: number }> }> = [];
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

  // --- Raw domains ----------------------------------------------------------
  // X: full time range (degenerate: all stamps equal → centered unit range).
  let rawXMin = times[0];
  let rawXMax = times[times.length - 1];
  if (!(rawXMax > rawXMin)) {
    rawXMin -= 0.5;
    rawXMax += 0.5;
  }
  // Y: shared scale, 5 % headroom. A range at or below a relative
  // epsilon counts as degenerate (covers `min == max` **and**
  // float-noise ranges around a constant value — e. g. solver noise
  // 1e-15 around 5 V, which would otherwise stretch over the whole
  // plot with every tick label rounding to the same number) →
  // centered ±0.5 range.
  let rawYMin = yMin;
  let rawYMax = yMax;
  const ySpan = rawYMax - rawYMin;
  if (ySpan <= 1e-9 * Math.max(Math.abs(rawYMin), Math.abs(rawYMax), 1)) {
    rawYMin -= 0.5;
    rawYMax += 0.5;
  } else {
    const pad = ySpan * 0.05;
    rawYMin -= pad;
    rawYMax += pad;
  }

  // --- View resolution (raw coordinates; invalid → full range) --------------
  const viewValid =
    view !== undefined &&
    view !== null &&
    Number.isFinite(view.xMin) &&
    Number.isFinite(view.xMax) &&
    Number.isFinite(view.yMin) &&
    Number.isFinite(view.yMax) &&
    view.xMax > view.xMin &&
    view.yMax > view.yMin;
  const vxMin = viewValid ? view.xMin : rawXMin;
  const vxMax = viewValid ? view.xMax : rawXMax;
  const vyMin = viewValid ? view.yMin : rawYMin;
  const vyMax = viewValid ? view.yMax : rawYMax;

  // --- Display coordinates (rebase + unit scale on the VISIBLE span) -------
  const xOrigin = times[0];
  const unit = pickTimeUnit(vxMax - vxMin);
  const xMin = (vxMin - xOrigin) * unit.scale;
  const xMax = (vxMax - xOrigin) * unit.scale;

  // Curve points → display coordinates; clipped to the view rectangle.
  // The visible pieces become separate **chunks** — no connection
  // across a clipped gap (2026-12-13 bugfix); without a view the curve
  // is one chunk.
  const displayCurves: PlotCurve[] = curves.map((curve) => {
    const flat = curve.points.map((pt) => ({
      x: (pt.x - xOrigin) * unit.scale,
      y: pt.y,
    }));
    if (flat.length === 0) {
      return { name: curve.name, color: curve.color, points: [] };
    }
    return {
      name: curve.name,
      color: curve.color,
      points: viewValid ? clipPolyline(flat, xMin, xMax, vyMin, vyMax) : [flat],
    };
  });

  // --- Y unit (V / A / none for mixed) + magnitude prefix --------------------
  // The magnitude comes from the **visible** y range (largest absolute
  // value) — same idea as the x unit following the visible span. The
  // tick positions stay raw (waveform units); the render scales the tick
  // numbers with `yUnitScale` and appends the prefixed label.
  let yUnitLabel: string | null = null;
  let yUnitScale = 1;
  if (curves.length > 0) {
    const allVoltage = curves.every((c) => /^v\s*\(/i.test(c.name));
    const allCurrent = curves.every((c) => /^i\s*\(/i.test(c.name));
    const base = allVoltage ? 'V' : allCurrent ? 'A' : null;
    if (base !== null) {
      const valueUnit = pickValueUnit(
        base,
        Math.max(Math.abs(vyMin), Math.abs(vyMax)),
      );
      yUnitLabel = valueUnit.label;
      yUnitScale = valueUnit.scale;
    }
  }

  // Tick density: target ~10-12 ticks regardless of plot width (LTspice-like).
  // The tick STEP adapts to the visible range, not the pixel width —
  // higher zoom levels add new ticks in the gaps.
  const targetTickCount = 12;

  return {
    drawn: true,
    times,
    xTicks: niceTicks(xMin, xMax, targetTickCount),
    yTicks: niceTicks(vyMin, vyMax),
    xMin,
    xMax,
    yMin: vyMin,
    yMax: vyMax,
    fullRange: { xMin: rawXMin, xMax: rawXMax, yMin: rawYMin, yMax: rawYMax },
    xOrigin,
    xUnitScale: unit.scale,
    xUnitLabel: unit.label,
    yUnitLabel,
    yUnitScale,
    curves: displayCurves,
  };
}

/**
 * Clips an open polyline to the axis-aligned rectangle (Liang–Barsky per
 * segment, data coordinates). Segments fully outside are dropped; the
 * visible parts keep their order and are returned as **chunks** — each
 * chunk is one contiguous visible polyline: consecutive visible segments
 * that share a boundary point extend the current chunk, a dropped
 * segment starts a new one. The caller draws one `<polyline>` per chunk,
 * so no line is ever drawn across a clipped gap. Boundary crossings
 * become new points.
 */
function clipPolyline(
  points: Array<{ x: number; y: number }>,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): Array<Array<{ x: number; y: number }>> {
  const out: Array<Array<{ x: number; y: number }>> = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // Liang–Barsky: parameter range [t0, t1] of the segment inside the rect.
    let t0 = 0;
    let t1 = 1;
    const edges: Array<[number, number]> = [
      [-dx, a.x - xMin],
      [dx, xMax - a.x],
      [-dy, a.y - yMin],
      [dy, yMax - a.y],
    ];
    let clipped = true;
    for (const [p, q] of edges) {
      if (p === 0) {
        if (q < 0) {
          clipped = false;
          break;
        }
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) {
            clipped = false;
            break;
          }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) {
            clipped = false;
            break;
          }
          if (r < t1) t1 = r;
        }
      }
    }
    if (!clipped || t0 >= t1) continue;
    const pa = { x: a.x + dx * t0, y: a.y + dy * t0 };
    const pb = { x: a.x + dx * t1, y: a.y + dy * t1 };
    const last = out[out.length - 1];
    const lastPoint = last !== undefined ? last[last.length - 1] : undefined;
    if (lastPoint !== undefined && lastPoint.x === pa.x && lastPoint.y === pa.y) {
      // Contiguous with the previous chunk: extend it.
      last.push(pb);
    } else {
      out.push([pa, pb]);
    }
  }
  return out;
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
    // A tick within the step's float noise of zero snaps to exactly 0 —
    // the accumulated `v += step` would otherwise drift it to ~1e-17
    // and the label would render as exponential noise (e. g.
    // `-2.77556e-014 mV`).
    const value = Math.abs(v) <= step * 1e-9 ? 0 : v;
    ticks.push({ value, label: formatOpNumber(value) });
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
 * The plot margins for a font size (px): left 64 (y tick labels), right
 * 20, top = font size + 18 (legend row above the plot rectangle),
 * bottom 44 (x tick labels). Shared by `renderPlot` and the gesture
 * module (`plot-gestures.ts` — the plot rectangle must match).
 */
export function plotMarginsFor(fontSize: number): PlotMargins {
  return {
    left: 64,
    right: 20,
    top: fontSize + 18, // legend row above the plot rectangle
    bottom: 44, // x tick labels
  };
}

/**
 * Maps client pixels (e. g. from a pointer event) to **display**
 * coordinates of the plotted model. `null` when the mapping is undefined
 * (no/zero-sized element box, no viewBox — jsdom without layout).
 */
export function plotPixelToData(
  svg: SVGSVGElement,
  model: PlotModel,
  config: RenderConfig,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  // viewBox size (renderPlot sets `0 0 width height`); fall back to the
  // width/height attributes, then to the element box itself.
  const viewBox = svg.getAttribute('viewBox');
  let vbWidth = rect.width;
  let vbHeight = rect.height;
  if (viewBox !== null) {
    const parts = viewBox.split(/[\s,]+/).map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
      vbWidth = parts[2];
      vbHeight = parts[3];
    }
  }
  if (vbWidth <= 0 || vbHeight <= 0) return null;
  const scale = rect.width / vbWidth; // uniform (viewBox keeps the ratio)
  const px = (clientX - rect.left) / scale;
  const py = (clientY - rect.top) / scale;
  const margins = plotMarginsFor(config.plotFontSize);
  const plotW = vbWidth - margins.left - margins.right;
  const plotH = vbHeight - margins.top - margins.bottom;
  if (plotW <= 0 || plotH <= 0) return null;
  return {
    x: model.xMin + ((px - margins.left) / plotW) * (model.xMax - model.xMin),
    y: model.yMin + ((vbHeight - margins.bottom - py) / plotH) * (model.yMax - model.yMin),
  };
}

/**
 * Renders the plot into `host` (an `<svg>` element the caller creates and
 * positions). Replaces all host content. `emptyText` is the localized
 * placeholder shown when nothing can be drawn (docs „Plot window
 * (Task 47)"). `view` (optional) zooms into a raw-coordinate rectangle
 * (2026-12-13, docs „Plot zoom/pan/units"). Returns the built model
 * (tests may inspect it).
 */
export function renderPlot(
  result: SimulationResult,
  host: SVGSVGElement,
  config: RenderConfig,
  emptyText: string,
  width = PLOT_WIDTH,
  height = PLOT_HEIGHT,
  view?: PlotView | null,
): PlotModel {
  while (host.firstChild !== null) host.removeChild(host.firstChild);
  host.setAttribute('width', String(width));
  host.setAttribute('height', String(height));
  host.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const model = buildPlotModel(result, config, view);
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
  const margins = plotMarginsFor(fontSize);
  const map = (x: number, y: number) => plotMap(x, y, model, margins, width, height);

  // --- Grid + axes ---------------------------------------------------------
  // The grid `<g>` is clipped to the **x-projection of the full data range**
  // (2026-12-13 follow-up): whenever the view passes the data range (zoom-out
  // or pan) the background grid stops at the data boundary — the visible mark
  // that the plot ends there. The clip applies always (harmless when the view
  // stays inside the data).
  const clipId = `plot-grid-clip-${(gridClipSeq += 1)}`;
  const defs = el('defs', {});
  const clipRect = el('rect', {});
  // `fullRange` is raw data coordinates; `plotMap` expects display
  // coordinates (rebased + unit-scaled) — convert first.
  const toDisplayX = (rawX: number) => (rawX - model.xOrigin) * model.xUnitScale;
  const fullLeft = map(toDisplayX(model.fullRange.xMin), model.yMin);
  const fullRight = map(toDisplayX(model.fullRange.xMax), model.yMin);
  clipRect.setAttribute('x', String(Math.min(fullLeft.x, fullRight.x)));
  clipRect.setAttribute('y', String(margins.top));
  clipRect.setAttribute(
    'width',
    String(Math.max(0, Math.abs(fullRight.x - fullLeft.x))),
  );
  clipRect.setAttribute('height', String(height - margins.top - margins.bottom));
  const clipPath = el('clipPath', { id: clipId });
  clipPath.appendChild(clipRect);
  defs.appendChild(clipPath);
  host.appendChild(defs);

  const grid = el('g', { 'data-plot-grid': '', 'clip-path': `url(#${clipId})` });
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

  // --- 0 V line (2026-12-13 user request; docs „Plot zoom/pan/units") ------
  // Horizontal, dashed, full plot width, in the background (after the grid,
  // below axes/curves/labels). Always drawn while 0 lies in the VISIBLE y
  // range — including at the very edge (`yMax === 0`).
  if (model.yMin <= 0 && model.yMax >= 0) {
    const zero = map(model.xMin, 0);
    host.appendChild(
      el('line', {
        x1: String(margins.left),
        y1: String(zero.y),
        x2: String(width - margins.right),
        y2: String(zero.y),
        stroke: config.plotGridColor,
        'stroke-width': '1',
        'stroke-dasharray': config.plotZeroLineDash,
        'data-plot-zero-line': '',
      }),
    );
  }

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

  // --- Tick labels (number + unit suffix — 2026-12-13 follow-up: the
  // unit stands after every tick number; there is no standalone axis
  // label anymore) -------------------------------------------------------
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
    // The tick NUMBER is scaled to the y unit (positions stay raw);
    // `formatOpNumber` absorbs the float noise of the multiplication.
    const number = formatOpNumber(tick.value * model.yUnitScale);
    text.textContent =
      model.yUnitLabel === null ? number : `${number} ${model.yUnitLabel}`;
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
    text.textContent = `${tick.label} ${model.xUnitLabel}`;
    labels.appendChild(text);
  }
  host.appendChild(labels);

  // --- Curves ----------------------------------------------------------------
  // One `<polyline>` per **chunk** (a clipped curve yields several; the
  // chunks are never connected across a clipped gap — 2026-12-13
  // bugfix, docs „Plot zoom/pan/units").
  const curveGroup = el('g', { 'data-plot-curves': '' });
  for (const curve of model.curves) {
    for (const chunk of curve.points) {
      if (chunk.length === 0) continue;
      const coords = chunk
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