/**
 * Unit tests for the pure plot module (Task 47; docs "Required test
 * cases" → "From Task 47"). Synthetic `SimulationResult`s, jsdom SVG
 * host — no WASM, no fixtures.
 */

import { RenderConfig, defaultConfig } from '../render/render';
import { SimulationResult } from '../types/sim';
import {
  buildPlotModel,
  niceTicks,
  plotMap,
  plotMarginsFor,
  plotPixelToData,
  pickTimeUnit,
  pickValueUnit,
  renderPlot,
} from './plot';

function svgHost(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.appendChild(svg);
  return svg;
}

/** Transient result: `n` curves × `m` samples on a linear time grid. */
function tranResult(names: string[], m = 11, tstep = 1e-4): SimulationResult {
  const times = Array.from({ length: m }, (_, i) => i * tstep);
  return {
    title: null,
    times,
    waveforms: names.map((name, c) => ({
      name,
      points: times.map((t) => Math.sin(t * 1000 + c) * 5 + c),
    })),
    warnings: [],
  };
}

const config: RenderConfig = defaultConfig;

describe('plot.ts niceTicks (Task 47)', () => {
  it('step is a 1/2/5×10ⁿ value for a synthetic range', () => {
    const ticks = niceTicks(0, 1e-3);
    expect(ticks.length).toBeGreaterThan(1);
    const step = ticks[1].value - ticks[0].value;
    const magnitude = Math.pow(10, Math.floor(Math.log10(step)));
    const frac = step / magnitude;
    expect([1, 2, 5]).toContain(Math.round(frac));
  });

  it('ticks cover the domain and are ascending', () => {
    const ticks = niceTicks(0, 1);
    expect(ticks[0].value).toBeGreaterThanOrEqual(0);
    expect(ticks[ticks.length - 1].value).toBeLessThanOrEqual(1);
    for (let i = 1; i < ticks.length; i += 1) {
      expect(ticks[i].value).toBeGreaterThan(ticks[i - 1].value);
    }
  });

  it('degenerate domain (max <= min) → single tick, no NaN', () => {
    const ticks = niceTicks(2, 2);
    expect(ticks).toHaveLength(1);
    expect(Number.isFinite(ticks[0].value)).toBe(true);
    expect(Number.isFinite(Number(ticks[0].label))).toBe(true);
  });
});

describe('plot.ts buildPlotModel (Task 47)', () => {
  it('no waveforms → not drawn', () => {
    const model = buildPlotModel(
      { title: null, times: [0, 1e-4], waveforms: [], warnings: [] },
      config,
    );
    expect(model.drawn).toBe(false);
    expect(model.curves).toHaveLength(0);
  });

  it('≤ 1 time point → not drawn', () => {
    const model = buildPlotModel(
      { title: null, times: [0], waveforms: [{ name: 'v(1)', points: [1] }], warnings: [] },
      config,
    );
    expect(model.drawn).toBe(false);
  });

  it('all curves share the y scale; min/max cover every waveform', () => {
    const model = buildPlotModel(tranResult(['v(1)', 'v(2)']), config);
    expect(model.drawn).toBe(true);
    let lo = Infinity;
    let hi = -Infinity;
    for (const curve of model.curves) {
      for (const chunk of curve.points) {
        for (const p of chunk) {
          if (p.y < lo) lo = p.y;
          if (p.y > hi) hi = p.y;
        }
      }
    }
    // 5 % headroom on each side of the data range.
    expect(model.yMin).toBeLessThanOrEqual(lo);
    expect(model.yMax).toBeGreaterThanOrEqual(hi);
    expect(model.yMax - model.yMin).toBeCloseTo((hi - lo) * 1.1, 6);
  });

  it('min == max → centered unit range, all values finite', () => {
    const model = buildPlotModel(
      {
        title: null,
        times: [0, 1e-4, 2e-4],
        waveforms: [{ name: 'v(1)', points: [3, 3, 3] }],
        warnings: [],
      },
      config,
    );
    expect(model.drawn).toBe(true);
    expect(model.yMin).toBeCloseTo(2.5, 9);
    expect(model.yMax).toBeCloseTo(3.5, 9);
    for (const t of [...model.xTicks, ...model.yTicks]) {
      expect(Number.isFinite(t.value)).toBe(true);
    }
  });

  it('near-degenerate y range (float noise) → centered ±0.5, distinct labels', () => {
    // Solver noise around a constant 5 V (transient starting at the
    // operating point): the range must not stretch over the whole plot
    // with every tick label rounding to "5".
    const model = buildPlotModel(
      {
        title: null,
        times: [0, 1e-4, 2e-4],
        waveforms: [{ name: 'v(1)', points: [5, 4.999999999999994, 5] }],
        warnings: [],
      },
      config,
    );
    expect(model.drawn).toBe(true);
    expect(model.yMin).toBeCloseTo(4.5, 9);
    expect(model.yMax).toBeCloseTo(5.5, 9);
    const labels = model.yTicks.map((t) => t.label);
    expect(labels.length).toBeGreaterThan(1);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('5');
  });

  it('curve colors cycle through plotColors', () => {
    const names = config.plotColors.map((_, i) => `v(${i + 1})`);
    const model = buildPlotModel(tranResult(names), config);
    model.curves.forEach((curve, i) => {
      expect(curve.color).toBe(config.plotColors[i % config.plotColors.length]);
    });
  });

  it('sample/time mismatch → only the common prefix is plotted', () => {
    const model = buildPlotModel(
      {
        title: null,
        times: [0, 1e-4, 2e-4],
        waveforms: [{ name: 'v(1)', points: [1, 2] }],
        warnings: [],
      },
      config,
    );
    // Unclipped → one chunk holding the two common-prefix samples.
    expect(model.curves[0].points).toHaveLength(1);
    expect(model.curves[0].points[0]).toHaveLength(2);
  });

  it('non-finite samples are skipped', () => {
    const model = buildPlotModel(
      {
        title: null,
        times: [0, 1e-4, 2e-4],
        waveforms: [{ name: 'v(1)', points: [1, NaN, 3] }],
        warnings: [],
      },
      config,
    );
    expect(model.curves[0].points).toHaveLength(1);
    expect(model.curves[0].points[0]).toHaveLength(2);
  });
});

describe('plot.ts plotMap (Task 47)', () => {
  it('maps the domain corners into the plot rectangle (y inverted)', () => {
    const model = buildPlotModel(tranResult(['v(1)']), config);
    const margins = { left: 64, right: 20, top: 28, bottom: 44 };
    const width = 720;
    const height = 400;
    const topLeft = plotMap(model.xMin, model.yMax, model, margins, width, height);
    const bottomRight = plotMap(model.xMax, model.yMin, model, margins, width, height);
    expect(topLeft.x).toBeCloseTo(margins.left, 6);
    expect(topLeft.y).toBeCloseTo(margins.top, 6);
    expect(bottomRight.x).toBeCloseTo(width - margins.right, 6);
    expect(bottomRight.y).toBeCloseTo(height - margins.bottom, 6);
  });
});

describe('plot.ts renderPlot (Task 47)', () => {
  it('one polyline per waveform, stroke = palette color, no NaN in attributes', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)', 'i(R1)']), svg, config, 'leer');
    const polylines = Array.from(svg.querySelectorAll('polyline'));
    expect(polylines).toHaveLength(2);
    expect(polylines[0]).toEqualAttribute('stroke', config.plotColors[0]);
    expect(polylines[1]).toEqualAttribute('stroke', config.plotColors[1]);
    for (const p of polylines) {
      expect(p.getAttribute('points')).not.toMatch(/NaN|Infinity/);
    }
  });

  it('legend: one entry per waveform with the curve color', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)', 'v(2)', 'i(R1)']), svg, config, 'leer');
    const legend = svg.querySelector('[data-plot-legend]');
    expect(legend).not.toBeNull();
    const rects = legend.querySelectorAll('rect');
    const texts = legend.querySelectorAll('text');
    expect(rects).toHaveLength(3);
    expect(texts).toHaveLength(3);
    expect(texts[0].textContent).toBe('v(1)');
    expect(rects[0]).toEqualAttribute('fill', config.plotColors[0]);
    expect(rects[1]).toEqualAttribute('fill', config.plotColors[1]);
  });

  it('legend entries are clickable: `[data-legend-entry]` per curve with `data-curve` + pointer cursor', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)', 'v(2)', 'i(R1)']), svg, config, 'leer');
    const entries = Array.from(svg.querySelectorAll('[data-legend-entry]'));
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.getAttribute('data-curve'))).toEqual([
      'v(1)',
      'v(2)',
      'i(R1)',
    ]);
    for (const entry of entries) {
      // Swatch + name live inside the entry; the pointer cursor is the
      // interaction affordance (user request 2026-12-12).
      expect(entry.querySelector('rect')).not.toBeNull();
      expect(entry.querySelector('text')).not.toBeNull();
      expect(entry.getAttribute('style')).toContain('cursor: pointer');
    }
  });

  it('grid/axes/labels use the config colors and font size', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)']), svg, config, 'leer');
    for (const line of Array.from(svg.querySelectorAll('[data-plot-grid] line'))) {
      expect(line).toEqualAttribute('stroke', config.plotGridColor);
    }
    for (const line of Array.from(svg.querySelectorAll('[data-plot-axes] line'))) {
      expect(line).toEqualAttribute('stroke', config.plotAxisColor);
    }
    for (const text of Array.from(svg.querySelectorAll('[data-plot-labels] text'))) {
      expect(text).toEqualAttribute('fill', config.plotTextColor);
      expect(text).toEqualAttribute('font-size', String(config.plotFontSize));
    }
  });

  it('undrawable result → placeholder text, no polylines', () => {
    const svg = svgHost();
    const model = renderPlot(
      { title: null, times: [0], waveforms: [], warnings: [] },
      svg,
      config,
      'Keine Daten',
    );
    expect(model.drawn).toBe(false);
    expect(svg.querySelectorAll('polyline')).toHaveLength(0);
    const empty = svg.querySelector('[data-plot-empty]');
    expect(empty).not.toBeNull();
    expect(empty.textContent).toBe('Keine Daten');
    expect(empty).toEqualAttribute('fill', config.plotTextColor);
  });

  it('second call replaces the host content (no accumulating)', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)']), svg, config, 'leer');
    renderPlot(tranResult(['v(1)']), svg, config, 'leer');
    expect(svg.querySelectorAll('polyline')).toHaveLength(1);
    expect(svg.querySelectorAll('[data-plot-grid]')).toHaveLength(1);
  });

  it('grid clip: [data-plot-grid] is clipped to the full-range x projection (2026-12-13 follow-up)', () => {
    const svg = svgHost();
    const width = 782;
    const height = 400;
    // View wider than the data on both x sides (zoom-out past the range).
    const view = { xMin: -1e-3, xMax: 2e-3, yMin: -5, yMax: 15 };
    const model = renderPlot(tranResult(['v(1)']), svg, config, 'leer', width, height, view);
    const grid = svg.querySelector('[data-plot-grid]');
    const clipAttr = grid.getAttribute('clip-path') ?? '';
    const match = /^url\(#(plot-grid-clip-\d+)\)$/.exec(clipAttr);
    expect(match).not.toBeNull();
    const clipRect = svg.querySelector(`#${match[1]} rect`);
    expect(clipRect).not.toBeNull();
    // The clip spans the mapped full-range x projection (data 0…1e-3 s
    // raw → display coordinates via xOrigin/xUnitScale).
    const margins = plotMarginsFor(config.plotFontSize);
    const toDisplayX = (rawX: number) => (rawX - model.xOrigin) * model.xUnitScale;
    const left = plotMap(toDisplayX(model.fullRange.xMin), model.yMin, model, margins, width, height).x;
    const right = plotMap(toDisplayX(model.fullRange.xMax), model.yMin, model, margins, width, height).x;
    expect(Number(clipRect.getAttribute('x'))).toBeCloseTo(left, 6);
    expect(Number(clipRect.getAttribute('x')) + Number(clipRect.getAttribute('width')))
      .toBeCloseTo(right, 6);
    // The data starts INSIDE the view → the clip starts right of the
    // margin (guards the raw→display conversion).
    expect(Number(clipRect.getAttribute('x'))).toBeGreaterThan(margins.left);
    // Vertical: the plot area (grid extent).
    expect(Number(clipRect.getAttribute('y'))).toBe(margins.top);
    expect(Number(clipRect.getAttribute('height')))
      .toBe(height - margins.top - margins.bottom);
  });

  it('grid clip: unique id per plot + full coverage while the view stays inside the data', () => {
    const svgA = svgHost();
    const svgB = svgHost();
    renderPlot(tranResult(['v(1)']), svgA, config, 'leer');
    renderPlot(tranResult(['v(1)']), svgB, config, 'leer');
    const idA = svgA.querySelector('[data-plot-grid]').getAttribute('clip-path');
    const idB = svgB.querySelector('[data-plot-grid]').getAttribute('clip-path');
    expect(idA).not.toBe(idB);
    // Inside the data (no view): the clip rect covers the whole plot area
    // (default width 720 — `PLOT_WIDTH`).
    const margins = plotMarginsFor(config.plotFontSize);
    const rect = svgA.querySelector(`#${idA.slice('url(#'.length, -1)} rect`);
    expect(Number(rect.getAttribute('x'))).toBeCloseTo(margins.left, 6);
    expect(Number(rect.getAttribute('width')))
      .toBeCloseTo(720 - margins.left - margins.right, 6);
  });
});

/* ---- 2026-12-13: full-range clamp target + 0 V line ---- */

describe('plot.ts fullRange (2026-12-13 grid-clip target)', () => {
  it('raw domains: full time range + 5 % headroom around the data y range', () => {
    const result = tranResult(['v(1)']);
    const model = buildPlotModel(result, config);
    // x: times[0] … times[last], no padding.
    expect(model.fullRange.xMin).toBe(0);
    expect(model.fullRange.xMax).toBeCloseTo(1e-3, 12);
    // y: data lo/hi ± 5 % of the span (computed in-test from the points).
    const pts = result.waveforms[0].points;
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    const pad = (hi - lo) * 0.05;
    expect(model.fullRange.yMin).toBeCloseTo(lo - pad, 12);
    expect(model.fullRange.yMax).toBeCloseTo(hi + pad, 12);
  });

  it('identical while a zoomed view is active (the clip target stays the raw data)', () => {
    const result = tranResult(['v(1)']);
    const full = buildPlotModel(result, config);
    const zoomed = buildPlotModel(result, config, {
      xMin: 2e-4,
      xMax: 6e-4,
      yMin: 0,
      yMax: 1,
    });
    expect(zoomed.fullRange).toEqual(full.fullRange);
  });

  it('degenerate y (constant 3) → centered 2.5…3.5', () => {
    const model = buildPlotModel(
      {
        title: null,
        times: [0, 1e-4, 2e-4],
        waveforms: [{ name: 'v(1)', points: [3, 3, 3] }],
        warnings: [],
      },
      config,
    );
    expect(model.fullRange.yMin).toBeCloseTo(2.5, 12);
    expect(model.fullRange.yMax).toBeCloseTo(3.5, 12);
  });

  it('undrawable model → all-zero fullRange', () => {
    const model = buildPlotModel(
      { title: null, times: [], waveforms: [], warnings: [] },
      config,
    );
    expect(model.drawn).toBe(false);
    expect(model.fullRange).toEqual({ xMin: 0, xMax: 0, yMin: 0, yMax: 0 });
  });
});

describe('plot.ts 0 V line (2026-12-13)', () => {
  it('drawn while 0 lies in the visible y range: full plot width, dashed, grid color, background layer', () => {
    const svg = svgHost();
    // tranResult(['v(1)']): data 0…≈4.21 V + 5 % pad → y −0.21…4.42, so
    // 0 is inside the (full) visible y range.
    renderPlot(tranResult(['v(1)']), svg, config, 'leer');
    const zero = svg.querySelector('[data-plot-zero-line]');
    expect(zero).not.toBeNull();
    // Full plot width: x 64…700 (viewBox width 720, right margin 20).
    expect(zero).toEqualAttribute('x1', '64');
    expect(zero).toEqualAttribute('x2', '700');
    // Dashed per the render config, grid color.
    expect(zero).toEqualAttribute('stroke-dasharray', config.plotZeroLineDash);
    expect(zero).toEqualAttribute('stroke', config.plotGridColor);
    // Background layer: a direct child right after the grid group,
    // before the axes group.
    const children = Array.from(svg.children);
    const gridIdx = children.findIndex((c) => c.hasAttribute('data-plot-grid'));
    const zeroIdx = children.indexOf(zero);
    const axesIdx = children.findIndex((c) => c.hasAttribute('data-plot-axes'));
    expect(zeroIdx).toBe(gridIdx + 1);
    expect(axesIdx).toBeGreaterThan(zeroIdx);
  });

  it('edge case: yMax = 0 → the line sits exactly at the plot top edge', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)']), svg, config, 'leer', 720, 400, {
      xMin: 0,
      xMax: 1e-3,
      yMin: -5,
      yMax: 0,
    });
    const zero = svg.querySelector('[data-plot-zero-line]');
    expect(zero).not.toBeNull();
    // 0 = yMax → the top of the plot rectangle (margin.top 28).
    expect(Number(zero!.getAttribute('y1'))).toBeCloseTo(28, 6);
  });

  it('absent while 0 lies outside the visible y range (zoomed above ground)', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)']), svg, config, 'leer', 720, 400, {
      xMin: 0,
      xMax: 1e-3,
      yMin: 1,
      yMax: 3,
    });
    expect(svg.querySelector('[data-plot-zero-line]')).toBeNull();
  });
});

/* ---- 2026-12-13: zoom view, time rebase/units, pixel mapping ---- */

describe('plot.ts pickTimeUnit (2026-12-13)', () => {
  it('picks the unit matching the visible time span (powers of 1000)', () => {
    expect(pickTimeUnit(5e-3)).toEqual({ label: 'ms', scale: 1e3 });
    expect(pickTimeUnit(2)).toEqual({ label: 's', scale: 1 });
    expect(pickTimeUnit(3e-6)).toEqual({ label: 'µs', scale: 1e6 });
    expect(pickTimeUnit(4e-9)).toEqual({ label: 'ns', scale: 1e9 });
    expect(pickTimeUnit(5e-13)).toEqual({ label: 'ps', scale: 1e12 });
  });

  it('non-positive/non-finite span → `s` fallback (no NaN)', () => {
    expect(pickTimeUnit(0)).toEqual({ label: 's', scale: 1 });
    expect(pickTimeUnit(-1)).toEqual({ label: 's', scale: 1 });
    expect(pickTimeUnit(NaN)).toEqual({ label: 's', scale: 1 });
  });
});

/** Result from 4.995 s to 5.0 s — the demo graph: reads 0.0 ms … 5.0 ms. */
function lateResult(): SimulationResult {
  const times = Array.from({ length: 11 }, (_, i) => 4.995 + i * 5e-4);
  return {
    title: null,
    times,
    waveforms: [{ name: 'v(1)', points: times.map((t) => t * 2) }],
    warnings: [],
  };
}

describe('plot.ts time axis rebase (2026-12-13)', () => {
  it('rebases to 0 at the first stamp, unit ms, labels are plain numbers', () => {
    const model = buildPlotModel(lateResult(), config);
    expect(model.xOrigin).toBeCloseTo(4.995, 9);
    expect(model.xUnitLabel).toBe('ms');
    // Display coordinates: 0 … 5 (ms).
    expect(model.xMin).toBeCloseTo(0, 6);
    expect(model.xMax).toBeCloseTo(5, 6);
    expect(model.xTicks[0].label).toBe('0');
    expect(model.xTicks[model.xTicks.length - 1].label).toBe('5');
    for (const tick of model.xTicks) {
      // Model tick labels stay plain numbers — the unit is appended to
      // the rendered tick texts (see "axis units" below).
      expect(tick.label).toMatch(/^-?[\d.]+(e[-+]\d+)?$/);
    }
  });

  it('a view zooms into the section: ticks move, finer step, curves clip', () => {
    const model = buildPlotModel(lateResult(), config, {
      xMin: 4.996,
      xMax: 4.997,
      yMin: 9.9,
      yMax: 10.1,
    });
    // Display coordinates (ms): 4.996…4.997 s → 1…2 ms (span 1 ms → ms).
    expect(model.xMin).toBeCloseTo(1, 6);
    expect(model.xMax).toBeCloseTo(2, 6);
    // Ticks only inside the view (labels move with the section; new,
    // finer ticks appear in the gaps — step 0.1 ms < the full-view 0.5 ms).
    for (const tick of model.xTicks) {
      expect(tick.value).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(tick.value).toBeLessThanOrEqual(2 + 1e-9);
    }
    const step = model.xTicks[1].value - model.xTicks[0].value;
    expect(step).toBeLessThan(0.5);
    // Curves clip to the view: no point outside the rectangle.
    expect(model.curves[0].points.length).toBeGreaterThan(0);
    for (const chunk of model.curves[0].points) {
      for (const p of chunk) {
        expect(p.x).toBeGreaterThanOrEqual(1 - 1e-6);
        expect(p.x).toBeLessThanOrEqual(2 + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(9.9 - 1e-6);
        expect(p.y).toBeLessThanOrEqual(10.1 + 1e-6);
      }
    }
  });

  it('invalid view (empty span / non-finite) → full-range fallback', () => {
    const result = lateResult();
    const base = buildPlotModel(result, config);
    const emptySpan = buildPlotModel(result, config, {
      xMin: 5,
      xMax: 4.995,
      yMin: 0,
      yMax: 1,
    });
    expect(emptySpan.xMin).toBeCloseTo(base.xMin, 9);
    expect(emptySpan.xMax).toBeCloseTo(base.xMax, 9);
    const nan = buildPlotModel(result, config, {
      xMin: NaN,
      xMax: 1,
      yMin: 0,
      yMax: 1,
    });
    expect(nan.xMin).toBeCloseTo(base.xMin, 9);
    expect(nan.yMax).toBeCloseTo(base.yMax, 9);
  });
});

describe('plot.ts axis units (2026-12-13)', () => {
  it('y unit: V for voltage curves, A for current-only, none for mixed', () => {
    expect(buildPlotModel(tranResult(['v(1)', 'v(2)']), config).yUnitLabel).toBe('V');
    expect(buildPlotModel(tranResult(['i(R1)']), config).yUnitLabel).toBe('A');
    expect(buildPlotModel(tranResult(['v(1)', 'i(R1)']), config).yUnitLabel).toBeNull();
  });

  /**
   * The y tick labels sit at x = margins.left − 8 = 56 (text-anchor
   * end); every other tick text is an x label. (2026-12-13 follow-up:
   * the unit stands after every tick number — there is no standalone
   * `[data-plot-units]` label anymore.)
   */
  function tickTexts(svg: SVGSVGElement): { y: string[]; x: string[] } {
    const y: string[] = [];
    const x: string[] = [];
    for (const t of Array.from(svg.querySelectorAll('[data-plot-labels] text'))) {
      if (t.getAttribute('x') === '56') y.push(t.textContent ?? '');
      else x.push(t.textContent ?? '');
    }
    return { y, x };
  }

  it('tick texts carry the unit suffix (y: V, x: the time unit)', () => {
    const svg = svgHost();
    renderPlot(lateResult(), svg, config, 'leer');
    expect(svg.querySelector('[data-plot-units]')).toBeNull();
    const { y, x } = tickTexts(svg);
    expect(y.length).toBeGreaterThan(0);
    expect(x.length).toBeGreaterThan(0);
    for (const label of y) expect(label).toMatch(/ V$/);
    for (const label of x) expect(label).toMatch(/ ms$/);
  });

  it('mixed curves → plain y numbers; current-only → A suffix', () => {
    const svg = svgHost();
    renderPlot(tranResult(['v(1)', 'i(R1)']), svg, config, 'leer');
    const mixed = tickTexts(svg);
    for (const label of mixed.y) expect(label).toMatch(/^-?[\d.]+(e[-+]\d+)?$/);
    for (const label of mixed.x) expect(label).toMatch(/ ms$/);
    const svg2 = svgHost();
    renderPlot(tranResult(['i(R1)']), svg2, config, 'leer');
    const current = tickTexts(svg2);
    expect(current.y.length).toBeGreaterThan(0);
    for (const label of current.y) expect(label).toMatch(/ A$/);
  });
});

/* ---- 2026-12-13 follow-up: y-unit scaling ---- */

describe('plot.ts pickValueUnit (2026-12-13)', () => {
  it('picks the unit matching the visible magnitude (powers of 1000)', () => {
    expect(pickValueUnit('V', 5e-3)).toEqual({ label: 'mV', scale: 1e3 });
    expect(pickValueUnit('V', 2)).toEqual({ label: 'V', scale: 1 });
    expect(pickValueUnit('V', 3e-6)).toEqual({ label: 'µV', scale: 1e6 });
    expect(pickValueUnit('V', 4e-9)).toEqual({ label: 'nV', scale: 1e9 });
    expect(pickValueUnit('V', 5e-13)).toEqual({ label: 'pV', scale: 1e12 });
    expect(pickValueUnit('A', 2e-3)).toEqual({ label: 'mA', scale: 1e3 });
  });

  it('non-positive/non-finite magnitude → base label, scale 1', () => {
    expect(pickValueUnit('V', 0)).toEqual({ label: 'V', scale: 1 });
    expect(pickValueUnit('A', -1)).toEqual({ label: 'A', scale: 1 });
    expect(pickValueUnit('V', NaN)).toEqual({ label: 'V', scale: 1 });
  });
});

/** Sine waveform with the given amplitude (times 0…1e-3 s). */
function amplitudeResult(name: string, amplitude: number): SimulationResult {
  const times = Array.from({ length: 11 }, (_, i) => i * 1e-4);
  return {
    title: null,
    times,
    waveforms: [{ name, points: times.map((t) => Math.sin(t * 1000) * amplitude) }],
    warnings: [],
  };
}

describe('plot.ts y unit scaling (2026-12-13)', () => {
  it('a ±0.005 V waveform → scale 1e3, label mV; tick positions stay raw', () => {
    const model = buildPlotModel(amplitudeResult('v(1)', 0.005), config);
    expect(model.yUnitScale).toBe(1e3);
    expect(model.yUnitLabel).toBe('mV');
    // Tick values stay in raw waveform units (the render scales them).
    for (const tick of model.yTicks) {
      expect(Math.abs(tick.value)).toBeLessThanOrEqual(0.006);
    }
  });

  it('current-only → mA; mixed curves → scale 1, label null', () => {
    const current = buildPlotModel(amplitudeResult('i(R1)', 0.002), config);
    expect(current.yUnitScale).toBe(1e3);
    expect(current.yUnitLabel).toBe('mA');
    const mixed = buildPlotModel(
      {
        title: null,
        times: amplitudeResult('v(1)', 0.005).times,
        waveforms: [
          { name: 'v(1)', points: amplitudeResult('v(1)', 0.005).waveforms[0].points },
          { name: 'i(R1)', points: amplitudeResult('i(R1)', 0.002).waveforms[0].points },
        ],
        warnings: [],
      },
      config,
    );
    expect(mixed.yUnitScale).toBe(1);
    expect(mixed.yUnitLabel).toBeNull();
  });

  it('a zero tick prints `0`, not float-drift exponential noise (mV band)', () => {
    // View band just below zero (the GUI case: a 30 px select drag
    // locks to a ~0.45 V band ending at y = 0): the accumulated
    // `v += step` drifts the zero tick to ~1e-17 — it must snap to 0
    // instead of rendering as `-2.77556e-014 mV`.
    const model = buildPlotModel(
      amplitudeResult('v(1)', 5),
      config,
      { xMin: 0, xMax: 1e-3, yMin: -0.45, yMax: 0 },
    );
    const zero = model.yTicks.find((t) => Math.abs(t.value) < 1e-9);
    expect(zero).toBeDefined();
    expect(zero!.value).toBe(0);
    expect(zero!.label).toBe('0');
    // No exponential-noise labels anywhere in the band.
    for (const tick of model.yTicks) expect(tick.label).not.toMatch(/e-/);
  });

  it('render: y tick texts are scaled (0…0.01 V → "0 mV"…"10 mV")', () => {
    const times = Array.from({ length: 11 }, (_, i) => i * 1e-4);
    const ramp: SimulationResult = {
      title: null,
      times,
      waveforms: [{ name: 'v(1)', points: times.map((t) => t * 10) }],
      warnings: [],
    };
    const svg = svgHost();
    renderPlot(ramp, svg, config, 'leer');
    const yLabels = Array.from(svg.querySelectorAll('[data-plot-labels] text'))
      .filter((t) => t.getAttribute('x') === '56')
      .map((t) => t.textContent ?? '');
    expect(yLabels.length).toBeGreaterThan(0);
    for (const label of yLabels) expect(label).toMatch(/ mV$/);
    expect(yLabels).toContain('0 mV');
    expect(yLabels).toContain('10 mV');
  });
});

describe('plot.ts plotPixelToData (2026-12-13)', () => {
  /** Stub the element box (jsdom has no layout). */
  function stubBox(
    svg: SVGSVGElement,
    width: number,
    height: number,
    left = 0,
    top = 0,
  ): void {
    (svg as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect =
      () => ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height });
  }

  it('maps client pixels to display coordinates (y inverted)', () => {
    const svg = svgHost();
    const model = renderPlot(tranResult(['v(1)']), svg, config, 'leer', 720, 400);
    stubBox(svg, 720, 400);
    // Plot rectangle: x 64…700 (margins left 64 / right 20), y 28…356
    // (top fontSize+18 = 28, bottom 44) — corners map to the domain.
    const topLeft = plotPixelToData(svg, model, config, 64, 28);
    const bottomRight = plotPixelToData(svg, model, config, 700, 356);
    expect(topLeft).not.toBeNull();
    expect(bottomRight).not.toBeNull();
    expect(topLeft!.x).toBeCloseTo(model.xMin, 6);
    expect(topLeft!.y).toBeCloseTo(model.yMax, 6);
    expect(bottomRight!.x).toBeCloseTo(model.xMax, 6);
    expect(bottomRight!.y).toBeCloseTo(model.yMin, 6);
  });

  it('no layout (0×0 rect, jsdom) → null', () => {
    const svg = svgHost();
    const model = renderPlot(tranResult(['v(1)']), svg, config, 'leer', 720, 400);
    expect(plotPixelToData(svg, model, config, 100, 100)).toBeNull();
  });
});

describe('plot.ts clipped chunks (2026-12-13 bugfix)', () => {
  /**
   * Triangular waveform 0/±5/±10 V over 0…10 s that leaves and
   * re-enters the band y ∈ [4.5, 5.5] three times (near the samples
   * 1, 3 and 9) — the classic "both sides of a clipped gap visible"
   * case: the pieces between the gaps must NOT be connected.
   */
  function gapResult(): SimulationResult {
    return {
      title: null,
      times: Array.from({ length: 11 }, (_, i) => i),
      waveforms: [
        { name: 'v(1)', points: [0, 5, 10, 5, 0, -5, -10, -5, 0, 5, 10] },
      ],
      warnings: [],
    };
  }

  const bandView = { xMin: 0, xMax: 10, yMin: 4.5, yMax: 5.5 };

  it('a curve clipped into pieces → one chunk per contiguous visible piece', () => {
    const model = buildPlotModel(gapResult(), config, bandView);
    expect(model.drawn).toBe(true);
    const chunks = model.curves[0].points;
    // Three visible pieces (around the samples 1, 3 and 9) — the old
    // flat list connected them across the clipped gaps.
    expect(chunks).toHaveLength(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThanOrEqual(2);
      for (const p of chunk) {
        // Every chunk point stays inside the view rectangle.
        expect(p.x).toBeGreaterThanOrEqual(model.xMin - 1e-9);
        expect(p.x).toBeLessThanOrEqual(model.xMax + 1e-9);
        expect(p.y).toBeGreaterThanOrEqual(model.yMin - 1e-9);
        expect(p.y).toBeLessThanOrEqual(model.yMax + 1e-9);
      }
      // A clipped piece starts and ends ON the band boundary
      // (Liang–Barsky crossings) — here both ends on a y edge.
      const firstY = chunk[0].y;
      const lastY = chunk[chunk.length - 1].y;
      expect(
        Math.min(Math.abs(firstY - model.yMin), Math.abs(firstY - model.yMax)),
      ).toBeLessThan(1e-9);
      expect(
        Math.min(Math.abs(lastY - model.yMin), Math.abs(lastY - model.yMax)),
      ).toBeLessThan(1e-9);
    }
    // Chunk 1: rises through the band (0.9 → 1.1 s); chunk 2: falls
    // back through it (2.9 → 3.1 s); chunk 3: rises again (8.9 → 9.1).
    expect(chunks[0][0].x).toBeCloseTo(0.9, 6);
    expect(chunks[0][chunks[0].length - 1].x).toBeCloseTo(1.1, 6);
    expect(chunks[1][0].x).toBeCloseTo(2.9, 6);
    expect(chunks[2][chunks[2].length - 1].x).toBeCloseTo(9.1, 6);
  });

  it('renderPlot draws one polyline per chunk (no connection across gaps)', () => {
    const svg = svgHost();
    renderPlot(gapResult(), svg, config, 'leer', 720, 400, bandView);
    const polylines = Array.from(svg.querySelectorAll('polyline[data-curve="v(1)"]'));
    expect(polylines).toHaveLength(3);
    for (const p of polylines) {
      expect(p.getAttribute('points')).not.toMatch(/NaN|Infinity/);
    }
    // No polyline spans a gap: every polyline's x stays inside one
    // piece (the old single polyline ran from x ≈ 0.9 s to 9.1 s).
    for (const p of polylines) {
      const xs = (p.getAttribute('points') ?? '')
        .split(' ')
        .map((pair) => Number(pair.split(',')[0]));
      const span = Math.max(...xs) - Math.min(...xs);
      // The plot rectangle is 636 px wide for a 10 s domain → a single
      // piece covers at most ~0.2 s ≈ 13 px plus stroke rounding.
      expect(span).toBeLessThan(30);
    }
  });

  it('unclipped curve → exactly one chunk (single polyline as before)', () => {
    const model = buildPlotModel(tranResult(['v(1)']), config);
    const chunks = model.curves[0].points;
    expect(chunks).toHaveLength(1);
    expect(chunks[0].length).toBeGreaterThan(0);
    const svg = svgHost();
    renderPlot(tranResult(['v(1)']), svg, config, 'leer');
    expect(svg.querySelectorAll('polyline[data-curve="v(1)"]')).toHaveLength(1);
  });
});