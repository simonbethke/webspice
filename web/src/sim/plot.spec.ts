/**
 * Unit tests for the pure plot module (Task 47; docs "Required test
 * cases" → "From Task 47"). Synthetic `SimulationResult`s, jsdom SVG
 * host — no WASM, no fixtures.
 */

import { RenderConfig, defaultConfig } from '../render/render';
import { SimulationResult } from '../types/sim';
import { buildPlotModel, niceTicks, plotMap, renderPlot } from './plot';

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
      for (const p of curve.points) {
        if (p.y < lo) lo = p.y;
        if (p.y > hi) hi = p.y;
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
    expect(model.curves[0].points).toHaveLength(2);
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
    expect(model.curves[0].points).toHaveLength(2);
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
});