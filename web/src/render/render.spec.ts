import {
  contentBox,
  defaultConfig,
  renderSchematic,
  renderSymbolPreview,
  RenderConfig,
  symbolLookupKey,
  viewBoxFor,
} from './render';
import {
  AsySymbol,
  GraphicPrimitive,
  Orientation,
  Schematic,
  Symbol,
} from '../types/ast';

const SVG_NS = 'http://www.w3.org/2000/svg';

function schematic(overrides: Partial<Schematic> = {}): Schematic {
  return {
    version: '4',
    sheet: { page: 1, width: 880, height: 680 },
    wires: [],
    flags: [],
    bustaps: [],
    symbols: [],
    texts: [],
    graphics: [],
    ...overrides,
  };
}

function svgHost(): SVGElement {
  return document.createElementNS(SVG_NS, 'svg');
}

/**
 * Only child of the host: the viewport `<g>` (Task 17; the viewer applies
 * the pan/zoom transform to **this**, not to the SVG root).
 */
function viewport(svg: SVGElement): SVGGElement {
  const vp = svg.querySelector('g.viewport');
  expect(vp).not.toBeNull();
  return vp as SVGGElement;
}

/**
 * Test .asy: line x=16 (y 8..96), pins (4,48)/(28,48), 4 .asy texts.
 * Window 3 → (16,52) (Value position, like the former BBox-center rule).
 */
function asy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [{ index: 3, x: 16, y: 52, name: 'Center', visible: 2 }],
    graphics: [{ Line: { x1: 16, y1: 8, x2: 16, y2: 96, style: 'Normal' } }],
    texts: [
      { x: -14, y: 80, justification: 'Left', text: 'lt' },
      { x: 32, y: 48, justification: 'Center', text: 'ct' },
      { x: 32, y: 10, justification: 'Right', text: 'rt' },
      { x: 32, y: 90, justification: 'VLeft', text: 'vt' },
    ],
    pins: [
      { x: 4, y: 48, justification: 'NONE', offset: 0, properties: {} },
      { x: 28, y: 48, justification: 'NONE', offset: 0, properties: {} },
    ],
  };
}

function sym(x: number, y: number, o: Orientation): Symbol {
  return {
    name: 'RES',
    x,
    y,
    orientation: o,
    attributes: { InstName: 'R1', Value: '10k' },
    windows: [],
  };
}

function symbols(): Map<string, AsySymbol> {
  return new Map([['res', asy()]]);
}

/** .asy with exactly one pin at local (20,20) and no windows. */
function indAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [],
    texts: [],
    pins: [{ x: 20, y: 20, justification: 'NONE', offset: 0, properties: {} }],
  };
}

function inds(): Map<string, AsySymbol> {
  return new Map([['ind', indAsy()]]);
}

function indSymbol(instName: string): Symbol {
  return {
    name: 'IND',
    x: 0,
    y: 0,
    orientation: 'R0',
    attributes: { InstName: instName, Value: '1H' },
    windows: [],
  };
}

// Default config with both toggles off — for clean element counts.
const noToggles = {
  ...defaultConfig,
  markUnconnectedPins: false,
  showGridPoints: false,
};

describe('render: Wires, Flags, BUSTAP', () => {
  it('render Wires as <polyline> in wireColor and penThickness', () => {
    const ast = schematic({ wires: [{ x1: 0, y1: 10, x2: 100, y2: 10 }] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const wires = Array.from(svg.querySelectorAll('polyline'));
    expect(wires).toHaveLength(1);
    // Straight wire → two points (docs „Render configuration").
    expect(wires[0]).toEqualAttribute('points', '0,10 100,10');
    expect(wires[0]).toEqualAttribute('stroke', '#FFA12E');
    expect(wires[0]).toEqualAttribute('stroke-width', '1');
    expect(wires[0]).toEqualAttribute('fill', 'none');
  });

  it('a wire with `via` renders one polyline through all points (Task 59 drag)', () => {
    const ast = schematic({
      wires: [{ x1: 0, y1: 0, x2: 100, y2: 50, via: [{ x: 100, y: 0 }] }],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const wires = Array.from(svg.querySelectorAll('polyline'));
    expect(wires).toHaveLength(1);
    expect(wires[0]).toEqualAttribute('points', '0,0 100,0 100,50');
  });

  it('render named FLAGs as netlabel text (netlabelColor)', () => {
    const ast = schematic({ flags: [{ name: 'VCC', x: 20, y: 30 }] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts).toHaveLength(1);
    expect(texts[0].textContent).toBe('VCC');
    expect(texts[0]).toEqualAttribute('x', '20');
    expect(texts[0]).toEqualAttribute('y', '30');
    expect(texts[0]).toEqualAttribute('fill', '#FFA12E');
    expect(texts[0]).toEqualAttribute('font-weight', 'bold');
    expect(texts[0]).toEqualAttribute('font-family', 'Tahoma');
    expect(texts[0]).toEqualAttribute('font-size', '10');
    expect(texts[0]).toEqualAttribute('text-anchor', 'middle');
    expect(Array.from(svg.querySelectorAll('circle'))).toHaveLength(0);
  });

  it('render .asc graphic lines with style dashes (symbolColor)', () => {
    const ast = schematic({
      graphics: [
        { Line: { x1: 0, y1: 0, x2: 100, y2: 0, style: 'Normal' } },
        { Line: { x1: 0, y1: 10, x2: 100, y2: 10, style: 'Bold' } },
        { Line: { x1: 0, y1: 20, x2: 100, y2: 20, style: 'Dashed' } },
        { Line: { x1: 0, y1: 30, x2: 100, y2: 30, style: 'Dotted' } },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const lines = Array.from(svg.querySelectorAll('line'));
    expect(lines).toHaveLength(4);
    lines.forEach((l) => {
      expect(l).toEqualAttribute('stroke', '#FFA12E');
      expect(l).toEqualAttribute('fill', 'none');
    });
    expect(lines[0]).toEqualAttribute('stroke-dasharray', 'none');
    expect(lines[0]).toEqualAttribute('stroke-width', '1');
    expect(lines[1]).toEqualAttribute('stroke-dasharray', 'none');
    expect(lines[1]).toEqualAttribute('stroke-width', '2');
    expect(lines[2]).toEqualAttribute('stroke-dasharray', '6 3');
    expect(lines[2]).toEqualAttribute('stroke-width', '1');
    expect(lines[3]).toEqualAttribute('stroke-dasharray', '2 2');
    expect(lines[3]).toEqualAttribute('stroke-width', '1');
  });

  it('render BUSTAP as a 4x4 square in pinColor', () => {
    const ast = schematic({ bustaps: [{ x: 10, y: 20 }] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const rect = svg.querySelector('rect');
    expect(rect).not.toBeNull();
    expect(rect).toEqualAttribute('x', '8');
    expect(rect).toEqualAttribute('y', '18');
    expect(rect).toEqualAttribute('width', '4');
    expect(rect).toEqualAttribute('height', '4');
    expect(rect).toEqualAttribute('fill', '#FFA12E');
    expect(rect).toEqualAttribute('stroke', 'none');
    expect(Array.from(svg.querySelectorAll('line'))).toHaveLength(0);
    expect(Array.from(svg.querySelectorAll('text'))).toHaveLength(0);
  });
});

describe('render: .asc TEXT', () => {
  it('render TEXT in textColor with anchor mapping and size rule', () => {
    const ast = schematic({
      texts: [
        { text: 'A', x: 10, y: 20, align: 'Left', size: 3, is_command: false },
        { text: 'B', x: 30, y: 30, align: 'Center', size: 10, is_command: false },
        { text: 'C', x: 50, y: 40, align: 'Right', size: 2, is_command: false },
        { text: 'D', x: 70, y: 50, align: 'Left', size: 4, is_command: false },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts).toHaveLength(4);
    texts.forEach((t) => {
      expect(t).toEqualAttribute('fill', '#ECE5DA');
      expect(t).toEqualAttribute('font-weight', 'bold');
      expect(t).toEqualAttribute('font-family', 'Tahoma');
    });
    expect(texts[0]).toEqualAttribute('x', '10');
    expect(texts[0]).toEqualAttribute('text-anchor', 'start');
    expect(texts[0]).toEqualAttribute('font-size', '10');
    expect(texts[1]).toEqualAttribute('text-anchor', 'middle');
    expect(texts[1]).toEqualAttribute('font-size', '33.3');
    expect(texts[2]).toEqualAttribute('text-anchor', 'end');
    expect(texts[2]).toEqualAttribute('font-size', '6.7');
    expect(texts[3]).toEqualAttribute('font-size', '13.3');
  });
});

describe('Object selection (2026-12-13): selection markers', () => {
  it('resolved .asy and fallback symbols carry data-sel="symbol" + the InstName label', () => {
    const ast = schematic({
      symbols: [
        sym(0, 0, 'R0'),
        {
          name: 'UNKNOWN',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'X9' },
          windows: [],
        },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);
    const sel = Array.from(svg.querySelectorAll('[data-sel]'));
    expect(sel).toHaveLength(2);
    expect(sel[0]).toEqualAttribute('data-sel', 'symbol');
    expect(sel[0]).toEqualAttribute('data-sel-label', 'R1');
    expect(sel[1]).toEqualAttribute('data-sel', 'symbol');
    expect(sel[1]).toEqualAttribute('data-sel-label', 'X9');
  });

  it('`.asc` TEXTs carry data-sel="text" + the displayed text (prefix stripped); wires/flags/netlabels carry none', () => {
    const ast = schematic({
      texts: [
        { text: '.tran 20u 10m', x: 10, y: 20, align: 'Left', size: 4, is_command: true },
        { text: '; comment', x: 10, y: 40, align: 'Left', size: 2, is_command: false },
      ],
      wires: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
      flags: [{ name: 'out', x: 5, y: 5 }],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    const sel = Array.from(svg.querySelectorAll('[data-sel]'));
    expect(sel).toHaveLength(2);
    expect(sel[0]).toEqualAttribute('data-sel', 'text');
    expect(sel[0]).toEqualAttribute('data-sel-label', '.tran 20u 10m');
    expect(sel[1]).toEqualAttribute('data-sel', 'text');
    expect(sel[1]).toEqualAttribute('data-sel-label', ' comment');
    // Wire and netlabel text are not selectable.
    expect(svg.querySelector('line[data-sel]')).toBeNull();
    const netlabel = Array.from(svg.querySelectorAll('text')).find(
      (t) => t.textContent === 'out'
    );
    expect(netlabel).toBeDefined();
    expect(netlabel!.hasAttribute('data-sel')).toBe(false);
  });

  it('`is_command` TEXTs carry data-directive + data-directive-index (Task 58); free text carries none', () => {
    const ast = schematic({
      texts: [
        { text: '; free text', x: 0, y: 0, align: 'Left', size: 2, is_command: false },
        { text: '!.tran 20u 10m', x: 10, y: 20, align: 'Left', size: 4, is_command: true },
        { text: '!.op', x: 20, y: 30, align: 'Left', size: 4, is_command: true },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    const directives = Array.from(svg.querySelectorAll('[data-directive]'));
    expect(directives).toHaveLength(2);
    expect(directives[0]).toEqualAttribute('data-directive', '1');
    expect(directives[0]).toEqualAttribute('data-directive-index', '1');
    expect(directives[0]).toEqualAttribute('data-sel-label', '.tran 20u 10m');
    expect(directives[1]).toEqualAttribute('data-directive', '1');
    expect(directives[1]).toEqualAttribute('data-directive-index', '2');
    // The free TEXT (index 0) carries no directive attributes.
    const free = Array.from(svg.querySelectorAll('text')).find(
      (t) => t.textContent === ' free text'
    );
    expect(free).toBeDefined();
    expect(free!.hasAttribute('data-directive')).toBe(false);
    expect(free!.hasAttribute('data-directive-index')).toBe(false);
  });

  it('wire <polyline>s carry data-wire-index and symbol <g>s (resolved + fallback) data-sym-index (Task 59)', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 0, x2: 10, y2: 0 },
        { x1: 10, y1: 0, x2: 20, y2: 0 },
      ],
      symbols: [
        sym(0, 0, 'R0'), // resolved (`res` in the library)
        {
          name: 'UNKNOWN',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'X9' },
          windows: [],
        }, // fallback box
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);
    const wires = Array.from(svg.querySelectorAll('polyline[data-wire-index]'));
    expect(wires).toHaveLength(2);
    expect(wires[0]).toEqualAttribute('data-wire-index', '0');
    expect(wires[1]).toEqualAttribute('data-wire-index', '1');
    const syms = Array.from(svg.querySelectorAll('[data-sel="symbol"]'));
    expect(syms).toHaveLength(2);
    expect(syms[0]).toEqualAttribute('data-sym-index', '0');
    expect(syms[1]).toEqualAttribute('data-sym-index', '1');
  });
});

describe('render: symbols (resolved .asy and fallback)', () => {
  it('render .asy geometry and upright labels (no pin dots)', () => {
    const ast = schematic({ symbols: [sym(0, 0, 'R0')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    expect(group).toEqualAttribute('transform', 'translate(0 0)');
    const line = group.querySelector('line');
    expect(line).not.toBeNull();
    expect(line).toEqualAttribute('stroke', '#FFA12E');

    // No pin dots in the symbol rendering (LTspice parity);
    // pins only feed into the junction and unconnected rules.
    expect(Array.from(group.querySelectorAll('circle'))).toHaveLength(0);

    // 4 .asy texts + InstName + Value
    const texts = Array.from(group.querySelectorAll('text'));
    expect(texts).toHaveLength(6);
    const byText = (content: string) =>
      texts.find((t) => t.textContent === content) as SVGTextElement;

    const value = byText('10k');
    expect(value.parentElement).toEqualAttribute('transform', 'translate(16 52)');
    expect(value).toEqualAttribute('x', '0');
    expect(value).toEqualAttribute('y', '0');
    expect(value).toEqualAttribute('text-anchor', 'middle');
    expect(value).toEqualAttribute('fill', '#ECE5DA');

    const inst = byText('R1');
    expect(inst.parentElement).toEqualAttribute('transform', 'translate(0 0)');
    expect(inst).toEqualAttribute('text-anchor', 'start');

    const vt = byText('vt');
    expect(vt.parentElement).toEqualAttribute(
      'transform',
      'translate(32 90) rotate(-90)',
    );
  });

  it('render missing .asy symbols as a fallback box with upright label', () => {
    const ast = schematic({ symbols: [sym(40, 10, 'R0')] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    expect(group).toEqualAttribute('transform', 'translate(40 10)');
    const frame = group.firstElementChild as SVGRectElement;
    expect(frame.tagName).toBe('rect');
    expect(frame).toEqualAttribute('x', '-16');
    expect(frame).toEqualAttribute('y', '-7');
    expect(frame).toEqualAttribute('width', '32');
    expect(frame).toEqualAttribute('height', '14');
    expect(frame).toEqualAttribute('stroke', '#FFA12E');
    expect(frame).toEqualAttribute('fill', 'none');

    expect(Array.from(group.querySelectorAll('circle'))).toHaveLength(0);
    const label = group.querySelector('text') as SVGTextElement;
    expect(label.textContent).toBe('R1');
    expect(label.parentElement).toEqualAttribute('transform', 'translate(0 0)');
    expect(label).toEqualAttribute('text-anchor', 'middle');
  });

  it.each([
    ['R0', '', 'translate(16 52)'],
    ['R90', 'rotate(90)', 'translate(16 52) rotate(-90)'],
    ['R180', 'rotate(180)', 'translate(16 52) rotate(-180)'],
    ['R270', 'rotate(270)', 'translate(16 52) rotate(-270)'],
    ['M0', 'scale(-1 1)', 'translate(16 52) scale(-1 1)'],
    ['M90', 'rotate(-90) scale(-1 1)', 'translate(16 52) matrix(0 1 1 0 0 0)'],
    ['M180', 'rotate(-180) scale(-1 1)', 'translate(16 52) scale(1 -1)'],
    ['M270', 'rotate(-270) scale(-1 1)', 'translate(16 52) matrix(0 -1 -1 0 0 0)'],
  ] as Array<[Orientation, string, string]>)(
    'Orientation %s: graphics/pins in the orientation transform, Value text counter-rotated',
    (o, outer, counter) => {
      const ast = schematic({ symbols: [sym(0, 0, o)] });
      const svg = svgHost();
      renderSchematic(ast, svg, symbols(), noToggles);

      const group = viewport(svg).firstElementChild as SVGGElement;
      expect(group).toEqualAttribute('transform', `translate(0 0)${outer ? ` ${outer}` : ''}`);
      const value = Array.from(group.querySelectorAll('text')).find(
        (t) => t.textContent === '10k',
      ) as SVGTextElement;
      expect(value.parentElement).toEqualAttribute('transform', counter);
      expect(value).toEqualAttribute('x', '0');
      expect(value).toEqualAttribute('y', '0');
    },
  );

  it('M180: text transforms without 180 / negative-x mirroring (acceptance)', () => {
    const ast = schematic({ symbols: [sym(100, 200, 'M180')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    expect(group).toEqualAttribute(
      'transform',
      'translate(100 200) rotate(-180) scale(-1 1)',
    );
    const texts = Array.from(group.querySelectorAll('text'));
    expect(texts.length).toBeGreaterThan(0);
    texts.forEach((text) => {
      const wrapper = text.closest('g[transform]');
      expect(wrapper).not.toBeNull();
      expect(wrapper.querySelector('text')).toBe(text);
      expect((wrapper as SVGGElement).getAttribute('transform')).not.toMatch(
        /180|scale\(-1 /,
      );
    });
    const inst = texts.find((t) => t.textContent === 'R1') as SVGTextElement;
    expect(inst.parentElement).toEqualAttribute(
      'transform',
      'translate(0 0) scale(1 -1)',
    );
  });

  it('M180: vertical .asy text combines counter-rotation + rotate(-90)', () => {
    const ast = schematic({ symbols: [sym(0, 0, 'M180')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    const vt = Array.from(group.querySelectorAll('text')).find(
      (t) => t.textContent === 'vt',
    ) as SVGTextElement;
    expect(vt.parentElement).toEqualAttribute(
      'transform',
      'translate(32 90) scale(1 -1) rotate(-90)',
    );
  });
});

describe('Bugfix 2026-12-04: basename lookup for path SYMBOL names', () => {
  function namedSym(name: string, attributes: Record<string, string> = {}): Symbol {
    return {
      name,
      x: 0,
      y: 0,
      orientation: 'R0',
      attributes: { InstName: 'R1', Value: '10k', ...attributes },
      windows: [],
    };
  }

  it('symbolLookupKey: last path segment (\\\\, \\ or /); empty → full name', () => {
    expect(symbolLookupKey('Misc\\\\triode')).toBe('triode');
    expect(symbolLookupKey('Misc\\triode')).toBe('triode');
    expect(symbolLookupKey('Misc/triode')).toBe('triode');
    expect(symbolLookupKey('triode')).toBe('triode');
    expect(symbolLookupKey('  triode  ')).toBe('triode');
    // Empty last segment → full trimmed name (defensive).
    expect(symbolLookupKey('Misc\\')).toBe('Misc\\');
  });

  it.each([
    ['Misc\\\\triode'],
    ['Misc\\triode'],
    ['Misc/triode'],
  ])('SYMBOL %s resolves via library basename `triode` (no fallback box)', (name) => {
    const ast = schematic({ symbols: [namedSym(name)] });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['triode', asy()]]), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    // Resolved: .asy geometry (Line), no 32×14 fallback box.
    expect(group.querySelector('rect')).toBeNull();
    expect(group.querySelector('line')).not.toBeNull();
  });

  it('pins of a path symbol count toward the junction matrix', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 20, x2: 20, y2: 20 },
        { x1: 20, y1: 0, x2: 20, y2: 20 },
      ],
      symbols: [namedSym('Misc\\\\ind', { InstName: 'L1', Value: '1H' })],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, inds(), {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const rects = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return r.getAttribute('fill') === '#FFBE5C';
    });
    // 2 wire ends + pin end (20,20) → 1 junction square (6×6, center 20,20).
    expect(rects).toHaveLength(1);
    expect(rects[0]).toEqualAttribute('x', '17');
    expect(rects[0]).toEqualAttribute('y', '17');
  });

  it('pins of a path symbol receive unconnected markers', () => {
    const ast = schematic({ symbols: [namedSym('Misc\\\\triode')] });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['triode', asy()]]), {
      ...defaultConfig,
      showGridPoints: false,
    });

    const markers = Array.from(svg.querySelectorAll('circle')).filter((c) => {
      return c.getAttribute('fill') === '#C00000';
    });
    // asy() has 2 pins, no wires → 2 markers.
    expect(markers).toHaveLength(2);
  });
});

describe('render: junctions (> 2 connection ends)', () => {
  it('3-wire T (3 ends) → point; free ends → none', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 10, x2: 50, y2: 10 },
        { x1: 50, y1: 10, x2: 100, y2: 10 },
        { x1: 50, y1: 0, x2: 50, y2: 10 },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('height') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    // Only (50,10) = T-junction; ends (0,10)/(100,10)/(50,0) stay without a point.
    expect(squares).toHaveLength(1);
    expect(squares[0]).toEqualAttribute('x', '47');
    expect(squares[0]).toEqualAttribute('y', '7');
  });

  it('2-wire corner (2 ends) → no point', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 0, x2: 100, y2: 0 },
        { x1: 100, y1: 0, x2: 100, y2: 50 },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('height') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    // (100,0) = corner with exactly 2 ends → no point; free ends not either.
    expect(squares).toHaveLength(0);
  });

  it('does not mark straight pass-throughs or free ends', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 10, x2: 50, y2: 10 },
        { x1: 50, y1: 10, x2: 100, y2: 10 },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, {
      ...defaultConfig,
      markUnconnectedPins: false,
    });
    expect(Array.from(svg.querySelectorAll('rect'))).toHaveLength(0);
  });

  it('crossing (4 ends) → point; free ends → none', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 10, x2: 50, y2: 10 },
        { x1: 100, y1: 10, x2: 50, y2: 10 },
        { x1: 50, y1: 0, x2: 50, y2: 10 },
        { x1: 50, y1: 60, x2: 50, y2: 10 },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    expect(squares).toHaveLength(1);
    expect(squares[0]).toEqualAttribute('x', '47');
    expect(squares[0]).toEqualAttribute('y', '7');
  });

  it('pin + pin + wire (3 ends) → point; free wire end not', () => {
    const ast = schematic({
      wires: [{ x1: 20, y1: 20, x2: 100, y2: 100 }],
      symbols: [indSymbol('L1'), indSymbol('L2')],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, inds(), {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    // (20,20): 2× pin + 1× wire = 3 ends → point; (100,100): 1 end → none.
    expect(squares).toHaveLength(1);
    expect(squares[0]).toEqualAttribute('x', '17');
    expect(squares[0]).toEqualAttribute('y', '17');
  });

  it('pin + 1 wire (2 ends) → no point', () => {
    const ast = schematic({
      wires: [{ x1: 20, y1: 20, x2: 100, y2: 100 }],
      symbols: [indSymbol('L1')],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, inds(), {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    expect(squares).toHaveLength(0);
  });

  it('flag/BUSTAP/text at a wire end do not count as ends', () => {
    const ast = schematic({
      wires: [{ x1: 0, y1: 0, x2: 50, y2: 50 }],
      flags: [{ name: 'VCC', x: 50, y: 50 }],
      bustaps: [{ x: 50, y: 50 }],
      texts: [
        { text: 'T', x: 50, y: 50, align: 'Left', size: 3, is_command: false },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, {
      ...defaultConfig,
      markUnconnectedPins: false,
    });

    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return (
        r.getAttribute('width') === '6' &&
        r.getAttribute('fill') === '#FFBE5C' &&
        r.getAttribute('stroke') === 'none'
      );
    });
    expect(squares).toHaveLength(0);

    // BUSTAP stays visible (4×4, pinColor), but does not count as an end.
    const bustap = Array.from(svg.querySelectorAll('rect')).find((r) => {
      return (
        r.getAttribute('width') === '4' && r.getAttribute('fill') === '#FFA12E'
      );
    }) as SVGRectElement;
    expect(bustap).toEqualAttribute('x', '48');
    expect(bustap).toEqualAttribute('y', '48');
  });

  it('showGridPoints: false → no grid points', () => {
    const ast = schematic({
      wires: [
        { x1: 0, y1: 10, x2: 50, y2: 10 },
        { x1: 50, y1: 10, x2: 100, y2: 10 },
        { x1: 50, y1: 0, x2: 50, y2: 10 },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    expect(Array.from(svg.querySelectorAll('rect'))).toHaveLength(0);
  });
});

describe('render: unconnected pins', () => {
  it('mark only unconnected pin endpoints (world coordinates)', () => {
    const ast = schematic({
      wires: [{ x1: 4, y1: 48, x2: 100, y2: 48 }],
      symbols: [sym(0, 0, 'R0')],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), {
      ...defaultConfig,
      showGridPoints: false,
    });

    const markers = Array.from(svg.querySelectorAll('circle')).filter((c) => {
      return c.getAttribute('fill') === '#C00000';
    });
    // Pin (4,48) = wire endpoint → no marker; pin (28,48) → circle r=2.
    expect(markers).toHaveLength(1);
    expect(markers[0]).toEqualAttribute('cx', '28');
    expect(markers[0]).toEqualAttribute('cy', '48');
    expect(markers[0]).toEqualAttribute('r', '2');
    expect(markers[0]).toEqualAttribute('stroke', 'none');
  });

  it('M180: pins mapped to world coordinates via the orientation mapping', () => {
    const ast = schematic({ symbols: [sym(0, 0, 'M180')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), {
      ...defaultConfig,
      showGridPoints: false,
    });

    const markers = Array.from(svg.querySelectorAll('circle')).filter((c) => {
      return c.getAttribute('fill') === '#C00000';
    });
    expect(markers).toHaveLength(2);
    const at = (x: number, y: number) =>
      markers.find(
        (m) =>
          Number(m.getAttribute('cx')) === x &&
          Number(m.getAttribute('cy')) === y,
      );
    expect(at(4, -48)).not.toBeNull();
    expect(at(28, -48)).not.toBeNull();
  });

  it('markUnconnectedPins: false → no markers', () => {
    const ast = schematic({ symbols: [sym(0, 0, 'R0')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), noToggles);
    expect(
      Array.from(svg.querySelectorAll('circle')).filter(
        (c) => c.getAttribute('fill') === '#C00000',
      ),
    ).toHaveLength(0);
  });
});

describe('render: ground symbol (FLAG 0)', () => {
  it('render bar + 3 decreasing bars in symbolColor', () => {
    const ast = schematic({ flags: [{ name: '0', x: 10, y: 20 }] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const lines = Array.from(svg.querySelectorAll('line'));
    expect(lines).toHaveLength(4);
    lines.forEach((l) => {
      expect(l).toEqualAttribute('stroke', '#FFA12E');
      expect(l).toEqualAttribute('stroke-width', '1');
    });
    const x1 = (v: number) => lines.find((l) => l.getAttribute('x1') === String(v));
    // Bar: (10,20)→(10,38)
    expect(x1(10)).toEqualAttribute('y1', '20');
    expect(x1(10)).toEqualAttribute('y2', '38');
    // Bar (half-width 9): (1,26)→(19,26)
    expect(x1(1)).toEqualAttribute('y1', '26');
    expect(x1(1) as SVGLineElement).toEqualAttribute('x2', '19');
    // Bar (half-width 6): (4,32)→(16,32)
    expect(x1(4)).toEqualAttribute('y1', '32');
    expect(x1(4) as SVGLineElement).toEqualAttribute('x2', '16');
    // Bar (half-width 3): (7,38)→(13,38)
    expect(x1(7)).toEqualAttribute('y1', '38');
    expect(x1(7) as SVGLineElement).toEqualAttribute('x2', '13');
    expect(Array.from(svg.querySelectorAll('text'))).toHaveLength(0);
  });

  it('contentBox extends the ground symbol by 18 LE downward', () => {
    const ast = schematic({ flags: [{ name: '0', x: 10, y: 20 }] });
    expect(contentBox(ast)).toStrictEqual({
      minX: 10,
      minY: 20,
      maxX: 10,
      maxY: 38,
    });
  });
});

describe('render: no sheet frame (SHEET)', () => {
  it('existing SHEET → no SHEET-frame <rect> (Bugfix 2026-12-04)', () => {
    const ast = schematic({ symbols: [sym(400, 340, 'R0')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols());

    // No (0,0,880×680) frame; the first viewport child is not a rect.
    const first = viewport(svg).firstElementChild as SVGElement;
    expect(first.tagName).not.toBe('rect');
    // Only <rect> in the output: the 32×14 fallback box (here: none,
    // RES is resolved) — in any case never the SHEET size.
    for (const r of Array.from(svg.querySelectorAll('rect'))) {
      expect(r).not.toEqualAttribute('width', '880');
      expect(r).not.toEqualAttribute('height', '680');
    }
    // viewBox stays content-based (content box ±10).
    expect(svg).toEqualAttribute('viewBox', '374 323 52 34');
  });
});

describe('render: contentBox / viewBox', () => {
  it('contentBox null for empty AST; SHEET → viewBox SHEET size', () => {
    const ast = schematic({});
    expect(contentBox(ast)).toBeNull();
    expect(viewBoxFor(ast)).toBe('0 0 880 680');
  });

  it('empty AST without SHEET → 100x100', () => {
    const ast = { ...schematic({}), sheet: null };
    expect(viewBoxFor(ast)).toBe('0 0 100 100');
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    expect(svg).toEqualAttribute('viewBox', '0 0 100 100');
  });

  it('wire content box ±10 LE viewBox', () => {
    const ast = schematic({
      wires: [{ x1: 10, y1: 10, x2: 100, y2: 50 }],
    });
    expect(contentBox(ast)).toStrictEqual({
      minX: 10,
      minY: 10,
      maxX: 100,
      maxY: 50,
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    expect(svg).toEqualAttribute('viewBox', '0 0 110 60');
  });

  it('FLAG positions in the content box (netlabel)', () => {
    expect(
      contentBox(schematic({ flags: [{ name: 'VCC', x: 20, y: 30 }] })),
    ).toStrictEqual({ minX: 20, minY: 30, maxX: 20, maxY: 30 });
  });

  it('symbol box: 32x14 around the anchor (±16/±7)', () => {
    expect(contentBox(schematic({ symbols: [sym(10, 20, 'R0')] }))).toStrictEqual({
      minX: -6,
      minY: 13,
      maxX: 26,
      maxY: 27,
    });
  });

  it('viewBox around netlabels without SHEET (±10)', () => {
    const ast = {
      ...schematic({
        flags: [
          { name: 'GND', x: 1, y: 1 },
          { name: 'NC', x: 41, y: 19 },
        ],
      }),
      sheet: null,
    };
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts.map((t) => t.textContent).sort()).toEqual(['GND', 'NC']);
    expect(Array.from(svg.querySelectorAll('circle'))).toHaveLength(0);
    expect(svg).toEqualAttribute('viewBox', '-9 -9 60 38');
  });

  it('viewBox around the ground symbol without SHEET (+18 LE below)', () => {
    const ast = {
      ...schematic({ flags: [{ name: '0', x: 10, y: 20 }] }),
      sheet: null,
    };
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);
    expect(svg).toEqualAttribute('viewBox', '0 10 20 38');
  });
});

describe('Task 10: render configuration', () => {
  it('defaultConfig = render-config.json (Tahoma/10/bold/#ECE5DA)', () => {
    expect(defaultConfig).toStrictEqual({
      fontFamily: 'Tahoma',
      fontSize: 10,
      fontBold: true,
      penThickness: 1,
      wireColor: '#FFA12E',
      symbolColor: '#FFA12E',
      textColor: '#ECE5DA',
      netlabelColor: '#FFA12E',
      pinColor: '#FFA12E',
      gridPointSize: 6,
      gridPointColor: '#FFBE5C',
      unconnectedPinColor: '#C00000',
      dataFlagColor: '#FFBE5C',
      plotColors: ['#FFA12E', '#FFBE5C', '#FF8A80', '#9CCC65', '#64B5F6', '#BA68C8'],
      plotGridColor: '#332E27',
      plotAxisColor: '#A29888',
      plotTextColor: '#ECE5DA',
      plotFontSize: 10,
      plotZeroLineDash: '6 4',
      markUnconnectedPins: true,
      showGridPoints: true,
    });
  });

  it('ad-hoc config drives typography, colors and toggles in the SVG', () => {
    const config = {
      ...defaultConfig,
      fontFamily: 'Verdana',
      fontSize: 20,
      fontBold: false,
      penThickness: 3,
      wireColor: '#123456',
      symbolColor: '#333333',
      textColor: '#222222',
      netlabelColor: '#444444',
      pinColor: '#555555',
      gridPointColor: '#666666',
      unconnectedPinColor: '#777777',
    };
    const ast = schematic({
      wires: [
        { x1: 0, y1: 10, x2: 50, y2: 10 },
        { x1: 50, y1: 50, x2: 50, y2: 10 },
        { x1: 50, y1: 10, x2: 50, y2: 100 },
      ],
      flags: [{ name: 'VCC', x: 30, y: 40 }],
      bustaps: [{ x: 80, y: 200 }],
      symbols: [sym(0, 0, 'R0')],
      texts: [
        { text: 'X', x: 80, y: 80, align: 'Left', size: 3, is_command: false },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), config);

    // Typography: family/size from the config, no bold.
    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts.length).toBeGreaterThan(0);
    texts.forEach((t) => {
      expect(t).toEqualAttribute('font-family', 'Verdana');
      expect(t.getAttribute('font-weight')).not.toBe('bold');
    });
    const asc = texts.find((t) => t.textContent === 'X') as SVGTextElement;
    expect(asc).toEqualAttribute('font-size', '20');
    expect(asc).toEqualAttribute('fill', '#222222');
    const value = texts.find((t) => t.textContent === '10k') as SVGTextElement;
    expect(value).toEqualAttribute('font-size', '20');
    expect(value).toEqualAttribute('fill', '#222222');

    // Wire: wireColor + 2× penThickness (Normal=1×)
    const wire = svg.querySelector('polyline[data-wire-index]');
    expect(wire).not.toBeNull();
    expect(wire).toEqualAttribute('stroke', '#123456');
    expect(wire).toEqualAttribute('stroke-width', '3');

    // .asy graphics: symbolColor
    const group = Array.from(svg.querySelectorAll('g')).find((g) => {
      return (g.getAttribute('transform') ?? '').startsWith('translate(0 0)');
    }) as SVGGElement;
    expect(group.querySelector('line')).toEqualAttribute('stroke', '#333333');

    // Netlabel: netlabelColor
    const netlabel = texts.find((t) => t.textContent === 'VCC') as SVGTextElement;
    expect(netlabel).toEqualAttribute('fill', '#444444');
    expect(netlabel).toEqualAttribute('text-anchor', 'middle');
    expect(netlabel).toEqualAttribute('font-size', '20');

    // No pin dots (LTspice parity); BUSTAP = 4×4 square in pinColor.
    expect(
      Array.from(svg.querySelectorAll('circle')).filter(
        (c) => c.getAttribute('fill') === '#555555',
      ),
    ).toHaveLength(0);
    const bustap = Array.from(svg.querySelectorAll('rect')).find(
      (r) => r.getAttribute('fill') === '#555555',
    ) as SVGRectElement;
    expect(bustap).toEqualAttribute('x', '78');
    expect(bustap).toEqualAttribute('y', '198');
    expect(bustap).toEqualAttribute('width', '4');
    expect(bustap).toEqualAttribute('height', '4');
    expect(bustap).toEqualAttribute('stroke', 'none');

    // Junction (T-junction (50,10), 3 ends): gridPointColor
    const square = Array.from(svg.querySelectorAll('rect')).find((r) => {
      return (
        r.getAttribute('fill') === '#666666' &&
        r.getAttribute('width') === '6'
      );
    }) as SVGRectElement;
    expect(square).toEqualAttribute('x', '47');
    expect(square).toEqualAttribute('y', '7');

    // Both pins unconnected (wire endpoints (0,10)/(50,10)): circles
    const markers = Array.from(svg.querySelectorAll('circle')).filter((c) => {
      return c.getAttribute('fill') === '#777777';
    });
    expect(markers).toHaveLength(2);
  });

  it('ad-hoc config: toggles off → frame/grid/markers off', () => {
    const config = {
      ...defaultConfig,
      markUnconnectedPins: false,
      showGridPoints: false,
    };
    const ast = schematic({
      wires: [{ x1: 0, y1: 10, x2: 50, y2: 10 }],
      symbols: [sym(0, 0, 'R0')],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), config);

    expect(Array.from(svg.querySelectorAll('rect'))).toHaveLength(0);
    // No grid points, no pin markers, no sheet frame.
    const squares = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      return r.getAttribute('width') === '6';
    });
    expect(squares).toHaveLength(0);
  });

  it('.asc-TEXT size rule clearly larger/smaller than the component label', () => {
    const ast = schematic({
      texts: [
        { text: 'big', x: 10, y: 20, align: 'Left', size: 10, is_command: false },
        { text: 'mid', x: 20, y: 20, align: 'Left', size: 4, is_command: false },
        { text: 'small', x: 30, y: 20, align: 'Left', size: 2, is_command: false },
      ],
      symbols: [sym(100, 100, 'R0')],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), {
      ...defaultConfig,
      markUnconnectedPins: false,
      showGridPoints: false,
    });

    const find = (name: string) =>
      Array.from(svg.querySelectorAll('text')).find(
        (t) => t.textContent === name,
      ) as SVGTextElement;
    // size 4 (13.3) > component label (10) > size 2 (6.7)
    expect(find('big').getAttribute('font-size')).toBe('33.3');
    expect(find('mid').getAttribute('font-size')).toBe('13.3');
    expect(find('small').getAttribute('font-size')).toBe('6.7');
    const label = Array.from(svg.querySelectorAll('text')).find(
      (t) => t.textContent === '10k',
    ) as SVGTextElement;
    expect(label.getAttribute('font-size')).toBe('10');
    expect(Number(find('mid').getAttribute('font-size'))).toBeGreaterThan(
      Number(label.getAttribute('font-size')),
    );
    expect(Number(find('small').getAttribute('font-size'))).toBeLessThan(
      Number(label.getAttribute('font-size')),
    );
  });
});

describe('Task 11: LTspice-faithful labels (windows)', () => {
  const cfg = {
    ...defaultConfig,
    markUnconnectedPins: false,
    showGridPoints: false,
  };

  it('InstName default (0,0); Value at the asy window; SpiceLine gone without a window', () => {
    const ast = schematic({ symbols: [sym(0, 0, 'R0')] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const texts = Array.from(svg.querySelectorAll('text'));
    const inst = texts.find((t) => t.textContent === 'R1') as SVGTextElement;
    expect(inst.parentElement).toEqualAttribute('transform', 'translate(0 0)');
    expect(inst).toEqualAttribute('text-anchor', 'start');
    const val = texts.find((t) => t.textContent === '10k') as SVGTextElement;
    expect(val.parentElement).toEqualAttribute('transform', 'translate(16 52)');
    expect(val).toEqualAttribute('text-anchor', 'middle');
    const spice = texts.find((t) =>
      (t.textContent ?? '').includes('SpiceLine'),
    );
    expect(spice).toBeUndefined();
  });

  it('instance window overrides the asy window (position + anchor)', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R0'),
      windows: [{ index: 3, x: 40, y: 60, name: 'Right', visible: 2 }],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const val = Array.from(svg.querySelectorAll('text')).find(
      (t) => t.textContent === '10k',
    ) as SVGTextElement;
    expect(val.parentElement).toEqualAttribute('transform', 'translate(40 60)');
    expect(val).toEqualAttribute('text-anchor', 'start');
  });

  it('Value fallback from .asy SYMATTR (Value) without an instance Value', () => {
    const s: Symbol = { ...sym(0, 0, 'R0'), attributes: { InstName: 'R1' } };
    const asyWith = asy();
    asyWith.properties = { Value: 'R5k' };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['res', asyWith]]), cfg);

    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts.find((t) => t.textContent === '10k')).toBeUndefined();
    const val = texts.find((t) => t.textContent === 'R5k') as SVGTextElement;
    expect(val.parentElement).toEqualAttribute('transform', 'translate(16 52)');
  });

  it('SpiceLine slot 39: display + non-bold + VTop baseline', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R0'),
      windows: [{ index: 39, x: 20, y: 30, name: 'VTop', visible: 2 }],
      attributes: {
        InstName: 'R1',
        Value: '10k',
        SpiceLine: '.ac dec 10 1k 100M 10',
      },
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const spice = Array.from(svg.querySelectorAll('text')).find(
      (t) => (t.textContent ?? '').startsWith('.ac'),
    ) as SVGTextElement;
    expect(spice.parentElement).toEqualAttribute('transform', 'translate(20 30)');
    expect(spice).toEqualAttribute('font-weight', 'normal');
    expect(spice).toEqualAttribute('dominant-baseline', 'text-after-edge');
  });

  it('.asc-TEXT: leading semicolon/exclamation mark is stripped', () => {
    const ast = schematic({
      texts: [
        {
          text: ';.ac dec 10 1k 100M 10',
          x: 5,
          y: 5,
          align: 'Left',
          size: 3,
          is_command: true,
        },
        {
          text: '!comment',
          x: 5,
          y: 15,
          align: 'Center',
          size: 3,
          is_command: false,
        },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, cfg);

    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts.map((t) => t.textContent).sort()).toEqual([
      '.ac dec 10 1k 100M 10',
      'comment',
    ]);
  });

  it('weight: InstName/Value/.asc-TEXT bold; SpiceLine/.asy-TEXT non-bold', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R0'),
      windows: [{ index: 39, x: 20, y: 30, name: 'Center', visible: 2 }],
      attributes: { InstName: 'R1', Value: '10k', SpiceLine: 'spice' },
    };
    const ast = schematic({
      symbols: [s],
      texts: [
        { text: 'X', x: 80, y: 80, align: 'Left', size: 3, is_command: false },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const find = (name: string) =>
      Array.from(svg.querySelectorAll('text')).find(
        (t) => t.textContent === name,
      ) as SVGTextElement;
    expect(find('R1')).toEqualAttribute('font-weight', 'bold');
    expect(find('10k')).toEqualAttribute('font-weight', 'bold');
    expect(find('X')).toEqualAttribute('font-weight', 'bold');
    expect(find('lt')).toEqualAttribute('font-weight', 'normal');
    expect(find('spice')).toEqualAttribute('font-weight', 'normal');
  });

  it('edge model: Top/Bottom → horizontally centered, baseline per edge', () => {
    const top: Symbol = {
      ...sym(0, 0, 'R0'),
      attributes: { InstName: 'RT', Value: 'top-val' },
      windows: [{ index: 3, x: 30, y: 40, name: 'Top', visible: 2 }],
    };
    const bot: Symbol = {
      ...sym(0, 100, 'R0'),
      attributes: { InstName: 'RB', Value: 'bot-val' },
      windows: [{ index: 3, x: 30, y: 40, name: 'Bottom', visible: 2 }],
    };
    const ast = schematic({ symbols: [top, bot] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const find = (name: string) =>
      Array.from(svg.querySelectorAll('text')).find(
        (t) => t.textContent === name,
      ) as SVGTextElement;
    const t = find('top-val');
    expect(t.parentElement).toEqualAttribute('transform', 'translate(30 40)');
    expect(t).toEqualAttribute('text-anchor', 'middle');
    expect(t).toEqualAttribute('dominant-baseline', 'text-after-edge');

    const b = find('bot-val');
    expect(b.parentElement).toEqualAttribute('transform', 'translate(30 40)');
    expect(b).toEqualAttribute('text-anchor', 'middle');
    expect(b).toEqualAttribute('dominant-baseline', 'text-before-edge');
  });

  it('VLeft/VCenter/VRight → start/central, middle/central, end/central', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R0'),
      attributes: {
        InstName: 'vl-name',
        Value: 'vc-val',
        SpiceLine: 'vp-line',
      },
      windows: [
        { index: 0, x: 10, y: 10, name: 'VLeft', visible: 2 },
        { index: 3, x: 20, y: 20, name: 'VCenter', visible: 2 },
        { index: 39, x: 30, y: 30, name: 'VRight', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const find = (name: string) =>
      Array.from(svg.querySelectorAll('text')).find(
        (t) => t.textContent === name,
      ) as SVGTextElement;
    const vl = find('vl-name');
    expect(vl.parentElement).toEqualAttribute('transform', 'translate(10 10)');
    expect(vl).toEqualAttribute('text-anchor', 'start');
    expect(vl).toEqualAttribute('dominant-baseline', 'central');

    const vc = find('vc-val');
    expect(vc.parentElement).toEqualAttribute('transform', 'translate(20 20)');
    expect(vc).toEqualAttribute('text-anchor', 'middle');
    expect(vc).toEqualAttribute('dominant-baseline', 'central');

    const vr = find('vp-line');
    expect(vr.parentElement).toEqualAttribute('transform', 'translate(30 30)');
    expect(vr).toEqualAttribute('text-anchor', 'end');
    expect(vr).toEqualAttribute('dominant-baseline', 'central');
    expect(vr).toEqualAttribute('font-weight', 'normal');
  });

  it('Invisible (instance) switches slots off — no asy fallback', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R0'),
      attributes: { InstName: 'R1', Value: '10k' },
      windows: [
        { index: 0, x: 5, y: 5, name: 'Invisible', visible: 1 },
        { index: 3, x: 16, y: 52, name: 'Invisible', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    // asy() carries window 3 'Center' — the instance `Invisible` wins:
    // neither InstName (slot 0) nor Value (slot 3) appear (no fallback).
    const texts = Array.from(svg.querySelectorAll('text'));
    expect(texts.map((t) => t.textContent)).not.toContain('R1');
    expect(texts.map((t) => t.textContent)).not.toContain('10k');
  });

  it('window world positions count into the contentBox', () => {
    // R0: world = anchor + local; R90: matrix [0 -1 1 0] → (x,y)→(−y,x).
    const r0: Symbol = {
      ...sym(100, 100, 'R0'),
      windows: [{ index: 3, x: 40, y: 60, name: 'Left', visible: 2 }],
    };
    expect(contentBox(schematic({ symbols: [r0] }))).toStrictEqual({
      minX: 84,
      minY: 93,
      maxX: 140,
      maxY: 160,
    });

    const r90: Symbol = {
      ...sym(100, 100, 'R90'),
      windows: [{ index: 3, x: 40, y: 60, name: 'Left', visible: 2 }],
    };
    // local (40,60) → R90 → (−60,40) → world (40,140) → extends minX/maxY.
    expect(contentBox(schematic({ symbols: [r90] }))).toStrictEqual({
      minX: 40,
      minY: 93,
      maxX: 116,
      maxY: 140,
    });
  });
});

describe('Symbol corpora (2026-11-29): rendering scope fixed to slots 0/3/39', () => {
  const cfg = {
    ...defaultConfig,
    markUnconnectedPins: false,
    showGridPoints: false,
  };

  it('metadata SYMATTRs (SpiceModel/Value2/SpiceLine2/Prefix/Description/ModelFile) stay invisible; only slot 0/3/39 labels', () => {
    const asyMeta: AsySymbol = {
      version: '4',
      symbolType: 'CELL',
      properties: {
        InstName: 'D',
        Value: 'VAL-ASY',
        SpiceLine: 'SL-ASY',
        SpiceModel: 'SPC-MODEL',
        Value2: '12',
        SpiceLine2: 'SL2-ASY',
        Prefix: 'X',
        Description: 'DESC-ASY',
        ModelFile: 'MF-ASY',
      },
      windows: [
        { index: 0, x: 8, y: 40, name: 'Left', visible: 2 },
        { index: 3, x: 16, y: 32, name: 'Center', visible: 2 },
        { index: 38, x: 2, y: 2, name: 'Center', visible: 2 },
        { index: 39, x: 24, y: 32, name: 'Center', visible: 2 },
        { index: 40, x: 30, y: 2, name: 'Center', visible: 2 },
        { index: 123, x: 40, y: 2, name: 'Center', visible: 2 },
      ],
      graphics: [{ Line: { x1: 0, y1: 0, x2: 48, y2: 40, style: 'Normal' } }],
      texts: [{ x: 10, y: 44, justification: 'Left', text: 'AD4695' }],
      pins: [],
    };
    const instance: Symbol = {
      name: 'ad4695',
      x: 50,
      y: 50,
      orientation: 'R0',
      // Instance attributes win over `.asy` properties (slots 3/39);
      // slot 0 (InstName) comes only from the instance.
      attributes: { InstName: 'U1', Value: 'VAL-INST', SpiceLine: 'SL-INST' },
      windows: [],
    };
    const ast = schematic({ symbols: [instance] });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['ad4695', asyMeta]]), cfg);

    // Exactly the three slot labels (0/3/39) + the single .asy TEXT — nothing else.
    const contents = Array.from(svg.querySelectorAll('text'))
      .map((t) => t.textContent ?? '')
      .sort();
    expect(contents).toEqual(['AD4695', 'SL-INST', 'U1', 'VAL-INST'].sort());

    // None of the (parsed) metadata values appears as rendered text,
    // not even via windows in slots 38/40/123.
    const joined = contents.join('\n');
    for (const meta of [
      'SPC-MODEL',
      '12',
      'SL2-ASY',
      'X',
      'DESC-ASY',
      'MF-ASY',
      'VAL-ASY',
      'SL-ASY',
    ]) {
      expect(joined).not.toContain(meta);
    }
  });
});

describe('Task 14: LTspice appearance match 2 (jtk3 geometry)', () => {
  const cfg = {
    ...defaultConfig,
    markUnconnectedPins: false,
    showGridPoints: false,
  };

  const byText = (svg: SVGElement, content: string) =>
    Array.from(svg.querySelectorAll('text')).find(
      (t) => t.textContent === content,
    ) as SVGTextElement;

  it('C30 M0/Left: name+value end/central, right text edge at the anchor', () => {
    const s: Symbol = {
      ...sym(0, 0, 'M0'),
      attributes: { InstName: 'C30', Value: '39n' },
      windows: [
        { index: 0, x: -51, y: 5, name: 'Left', visible: 2 },
        { index: 3, x: -50, y: 45, name: 'Left', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const name = byText(svg, 'C30');
    expect(name.parentElement).toEqualAttribute(
      'transform',
      'translate(-51 5) scale(-1 1)',
    );
    expect(name).toEqualAttribute('text-anchor', 'end');
    expect(name).toEqualAttribute('dominant-baseline', 'central');

    const val = byText(svg, '39n');
    expect(val.parentElement).toEqualAttribute(
      'transform',
      'translate(-50 45) scale(-1 1)',
    );
    expect(val).toEqualAttribute('text-anchor', 'end');
    expect(val).toEqualAttribute('dominant-baseline', 'central');
  });

  it('D1 R180: name Left→end, value VRight→end, both horizontal', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R180'),
      attributes: { InstName: 'D1', Value: 'BZX84B18VL' },
      windows: [
        { index: 0, x: 24, y: 64, name: 'Left', visible: 2 },
        { index: 3, x: 49, y: -66, name: 'VRight', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const name = byText(svg, 'D1');
    expect(name.parentElement).toEqualAttribute(
      'transform',
      'translate(24 64) rotate(-180)',
    );
    expect(name).toEqualAttribute('text-anchor', 'end');
    expect(name).toEqualAttribute('dominant-baseline', 'central');

    const val = byText(svg, 'BZX84B18VL');
    expect(val.parentElement).toEqualAttribute(
      'transform',
      'translate(49 -66) rotate(-180)',
    );
    expect(val).toEqualAttribute('text-anchor', 'end');
    expect(val).toEqualAttribute('dominant-baseline', 'central');
  });

  it('D2 R270: Name VTop→middle/above, Value VBottom→middle/below', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R270'),
      attributes: { InstName: 'D2', Value: 'BZX84B18VL' },
      windows: [
        { index: 0, x: 36, y: 32, name: 'VTop', visible: 2 },
        { index: 3, x: -4, y: 32, name: 'VBottom', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const name = byText(svg, 'D2');
    expect(name.parentElement).toEqualAttribute(
      'transform',
      'translate(36 32) rotate(-270)',
    );
    expect(name).toEqualAttribute('text-anchor', 'middle');
    expect(name).toEqualAttribute('dominant-baseline', 'text-after-edge');

    const val = byText(svg, 'BZX84B18VL');
    expect(val.parentElement).toEqualAttribute(
      'transform',
      'translate(-4 32) rotate(-270)',
    );
    expect(val).toEqualAttribute('text-anchor', 'middle');
    expect(val).toEqualAttribute('dominant-baseline', 'text-before-edge');
  });

  it('R24 R90: Name VBottom→middle/below, Value VTop→middle/above', () => {
    const s: Symbol = {
      ...sym(0, 0, 'R90'),
      attributes: { InstName: 'R24', Value: '100k' },
      windows: [
        { index: 0, x: 5, y: 56, name: 'VBottom', visible: 2 },
        { index: 3, x: 27, y: 56, name: 'VTop', visible: 2 },
      ],
    };
    const ast = schematic({ symbols: [s] });
    const svg = svgHost();
    renderSchematic(ast, svg, symbols(), cfg);

    const name = byText(svg, 'R24');
    expect(name.parentElement).toEqualAttribute(
      'transform',
      'translate(5 56) rotate(-90)',
    );
    expect(name).toEqualAttribute('text-anchor', 'middle');
    expect(name).toEqualAttribute('dominant-baseline', 'text-before-edge');

    const val = byText(svg, '100k');
    expect(val.parentElement).toEqualAttribute(
      'transform',
      'translate(27 56) rotate(-90)',
    );
    expect(val).toEqualAttribute('text-anchor', 'middle');
    expect(val).toEqualAttribute('dominant-baseline', 'text-after-edge');
  });
});

describe('Task 17: viewport wrapper', () => {
  it('renderSchematic: exactly one <g class="viewport"> as host child', () => {
    const ast = schematic({
      wires: [{ x1: 0, y1: 10, x2: 50, y2: 10 }],
      symbols: [sym(40, 10, 'R0')],
      texts: [
        { text: 'X', x: 80, y: 80, align: 'Left', size: 3, is_command: false },
      ],
    });
    const svg = svgHost();
    const vp = renderSchematic(ast, svg, symbols(), noToggles);

    // Only child of the host = the viewport `<g>`; the host itself
    // carries no pan/zoom transform (stays clean for `getScreenCTM()`).
    expect(svg.childNodes.length).toBe(1);
    expect(svg.firstElementChild).toBe(vp);
    expect(vp).toEqualAttribute('class', 'viewport');
    expect(svg.getAttribute('transform')).toBeNull();

    // Wire, .asc TEXT and symbol geometry live in the viewport.
    expect(vp.querySelector('line')).not.toBeNull();
    expect(vp.querySelector('text')).not.toBeNull();
    const symGroups = Array.from(vp.querySelectorAll('g')).filter(
      (g) => (g.getAttribute('transform') ?? '').startsWith('translate(40 10)'),
    );
    expect(symGroups).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Task 18: .asy arc fidelity (LED/inductor, real corpus data)
// ---------------------------------------------------------------------------

/** One ARC primitive (Style Normal) from .asy line data. */
function arcPrim(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number
): GraphicPrimitive {
  return { Arc: { x1, y1, x2, y2, x3, y3, x4, y4, style: 'Normal' } };
}

/**
 * Parses `M x3 y3 A r r 0 large sweep x4 y4` (Task-18 contract);
 * every other form (incl. NaN, line) fails.
 */
function parseArcD(d: string): {
  sx: number;
  sy: number;
  r1: number;
  r2: number;
  large: number;
  sweep: number;
  ex: number;
  ey: number;
} {
  const m = d.match(
    /^M\s+(-?[\d.]+)\s+(-?[\d.]+)\s+A\s+(-?[\d.]+)\s+(-?[\d.]+)\s+0\s+([01])\s+([01])\s+(-?[\d.]+)\s+(-?[\d.]+)$/
  );
  if (m === null) {
    throw new Error(`expected M P3 A r r 0 <large> <sweep> P4, but d="${d}"`);
  }
  const t = m.slice(1).map(Number);
  return {
    sx: t[0],
    sy: t[1],
    r1: t[2],
    r2: t[3],
    large: t[4],
    sweep: t[5],
    ex: t[6],
    ey: t[7],
  };
}

/** LED symbol (`sym/LED.asy`): the 4 real `ARC` lines. */
function ledAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [
      arcPrim(40, 20, 56, 36, 56, 28, 40, 24), // ARC 40 20 56 36 56 28 40 24
      arcPrim(56, 20, 72, 36, 56, 28, 72, 32), // ARC 56 20 72 36 56 28 72 32
      arcPrim(40, 36, 56, 52, 56, 44, 40, 40), // ARC 40 36 56 52 56 44 40 40
      arcPrim(56, 36, 72, 52, 56, 44, 72, 48), // ARC 56 36 72 52 56 44 72 48
    ],
    texts: [],
    pins: [],
  };
}

/** Coil symbol (`sym/ind.asy`): the 3 real `ARC` lines. */
function coilAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [
      arcPrim(0, 40, 32, 72, 4, 68, 4, 44), // ARC 0 40 32 72 4 68 4 44
      arcPrim(0, 64, 32, 96, 16, 96, 4, 68), // ARC 0 64 32 96 16 96 4 68
      arcPrim(0, 16, 32, 48, 4, 44, 16, 16), // ARC 0 16 32 48 4 44 16 16
    ],
    texts: [],
    pins: [],
  };
}

describe('Task 18 (Redo): .asy arc fidelity (LED/coil, BBox-ellipse model)', () => {
  it('LED: 4 BBox-ellipse arcs (rx=ry=8), CCW (sweep=0), all major arcs', () => {
    const ast = schematic({
      symbols: [
        {
          name: 'LED',
          x: 0,
          y: 0,
          orientation: 'R0',
          attributes: { InstName: 'D1', Value: 'LED' },
          windows: [],
        },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['led', ledAsy()]]), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    const paths = Array.from(group.querySelectorAll('path'));
    expect(paths).toHaveLength(4);

    // Endpoints = ellipse points in vector direction (±8,∓4); offsets
    // 8·(2/√5, 1/√5) = (2K, K) with K = 8/√5
    const K = 8 / Math.sqrt(5);

    const a = parseArcD(paths[0].getAttribute('d')!);
    expect(a.r1).toBe(8); // rx = |x2−x1|/2
    expect(a.r2).toBe(8); // ry = |y2−y1|/2
    expect([a.large, a.sweep]).toEqual([0, 0]); // 153.43°, minor arc, CCW
    expect([a.sx, a.sy]).toEqual([56, 28]); // Start on the ellipse, direction (8,0)
    expect(a.ex).toBeCloseTo(48 - 2 * K, 9); // endpoint in direction (−8,−4)
    expect(a.ey).toBeCloseTo(28 - K, 9);

    const b = parseArcD(paths[1].getAttribute('d')!);
    expect(b.r1).toBe(8);
    expect(b.r2).toBe(8);
    expect([b.large, b.sweep]).toEqual([0, 0]); // sweep direction not interchangeable
    expect([b.sx, b.sy]).toEqual([56, 28]);
    expect(b.ex).toBeCloseTo(64 + 2 * K, 9);
    expect(b.ey).toBeCloseTo(28 + K, 9);

    const c = parseArcD(paths[2].getAttribute('d')!);
    expect(c.r1).toBe(8);
    expect(c.r2).toBe(8);
    expect([c.large, c.sweep]).toEqual([0, 0]);
    expect([c.sx, c.sy]).toEqual([56, 44]);
    expect(c.ex).toBeCloseTo(48 - 2 * K, 9);
    expect(c.ey).toBeCloseTo(44 - K, 9);

    const d = parseArcD(paths[3].getAttribute('d')!);
    expect(d.r1).toBe(8);
    expect(d.r2).toBe(8);
    expect([d.large, d.sweep]).toEqual([0, 0]);
    expect([d.sx, d.sy]).toEqual([56, 44]);
    expect(d.ex).toBeCloseTo(64 + 2 * K, 9);
    expect(d.ey).toBeCloseTo(44 + K, 9);
  });

  it('coil (ind.asy): 3 major arcs (270°/225°/225°, rx=ry=16), sweep=0 (CCW)', () => {
    const ast = schematic({
      symbols: [
        {
          name: 'IND',
          x: 0,
          y: 0,
          orientation: 'R0',
          attributes: { InstName: 'L1', Value: '1H' },
          windows: [],
        },
      ],
    });
    const svg = svgHost();
    renderSchematic(ast, svg, new Map([['ind', coilAsy()]]), noToggles);

    const group = viewport(svg).firstElementChild as SVGGElement;
    const paths = Array.from(group.querySelectorAll('path'));
    expect(paths).toHaveLength(3);

    // Vectors (±12,±12) → ellipse offset 16/√2 = 8√2; vectors (0,±16) → exact
    const S = 8 * Math.SQRT2;

    // ind1: center (16,56), CCW angular range 270°
    const a = parseArcD(paths[0].getAttribute('d')!);
    expect(a.r1).toBe(16);
    expect(a.r2).toBe(16);
    expect([a.large, a.sweep]).toEqual([1, 0]); // major arc, CCW (screen)
    expect(a.sx).toBeCloseTo(16 - S, 9);
    expect(a.sy).toBeCloseTo(56 + S, 9);
    expect(a.ex).toBeCloseTo(16 - S, 9);
    expect(a.ey).toBeCloseTo(56 - S, 9);

    // ind2: center (16,80), CCW angular range 225°
    const b = parseArcD(paths[1].getAttribute('d')!);
    expect(b.r1).toBe(16);
    expect(b.r2).toBe(16);
    expect([b.large, b.sweep]).toEqual([1, 0]);
    expect([b.sx, b.sy]).toEqual([16, 96]);
    expect(b.ex).toBeCloseTo(16 - S, 9);
    expect(b.ey).toBeCloseTo(80 - S, 9);

    // ind3: center (16,32), CCW angular range 225°
    const c = parseArcD(paths[2].getAttribute('d')!);
    expect(c.r1).toBe(16);
    expect(c.r2).toBe(16);
    expect([c.large, c.sweep]).toEqual([1, 0]);
    expect(c.sx).toBeCloseTo(16 - S, 9);
    expect(c.sy).toBeCloseTo(32 + S, 9);
    expect([c.ex, c.ey]).toEqual([16, 16]);
  });

  it('P3/P4 = angle vectors: radial scaling → identical d (only direction matters)', () => {
    // LED arc 1, center (48,28): vectors (8,0) and (−8,−4) radially scaled by
    // factors 3 and 1.5: (72,28) = Z + 3·(8,0), (36,22) = Z + 1.5·(−8,−4).
    // Same directions → identical arc, identical d attribute.
    const ref = schematic({ graphics: [arcPrim(40, 20, 56, 36, 56, 28, 40, 24)] });
    const scaled = schematic({ graphics: [arcPrim(40, 20, 56, 36, 72, 28, 36, 22)] });

    const svg1 = svgHost();
    renderSchematic(ref, svg1, undefined, noToggles);
    const svg2 = svgHost();
    renderSchematic(scaled, svg2, undefined, noToggles);

    const d1 = viewport(svg1).querySelector('path')!.getAttribute('d')!;
    const d2 = viewport(svg2).querySelector('path')!.getAttribute('d')!;
    expect(d2).toBe(d1);
  });

  it('degenerate (zero width of the BBox) → chord as a straight line, no NaN', () => {
    const ast = schematic({ graphics: [arcPrim(20, 0, 20, 30, 20, 10, 20, 22)] });
    const svg = svgHost();
    renderSchematic(ast, svg, undefined, noToggles);

    const p = viewport(svg).querySelector('path');
    expect(p).not.toBeNull();
    expect(p).toEqualAttribute('d', 'M 20 10 L 20 22');
    expect(p!.getAttribute('d')!.includes('NaN')).toBe(false);

    // Content box of the degenerate arc = chord endpoints
    expect(contentBox(ast)).toStrictEqual({ minX: 20, minY: 10, maxX: 20, maxY: 22 });
  });

  it('content box = literal BBox rectangle (as for CIRCLE), not the arc full circle', () => {
    // LED arc 2: BBox 56..72 × 20..36; the circumscribed full circle
    // (center (65.5,24), r = √106.25) and the point-1 BBox would be wrong.
    const ast = schematic({ graphics: [arcPrim(56, 20, 72, 36, 56, 28, 72, 32)] });
    expect(contentBox(ast)).toStrictEqual({ minX: 56, minY: 20, maxX: 72, maxY: 36 });
  });
});

// ---------------------------------------------------------------------------
// renderSymbolPreview (Task 27, library window)
// ---------------------------------------------------------------------------

/** Synthetic .asy: line + rectangle + ellipse + arc + 2 TEXTs. */
function previewAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [
      { Line: { x1: 0, y1: 0, x2: 100, y2: 0, style: 'Normal' } },
      { Rectangle: { x1: 10, y1: 10, x2: 60, y2: 40, style: 'Normal' } },
      { Circle: { x1: 70, y1: 20, x2: 90, y2: 40, style: 'Normal' } },
      { Arc: { x1: 0, y1: 50, x2: 40, y2: 90, x3: 20, y3: 60, x4: 40, y4: 55, style: 'Normal' } },
    ],
    texts: [
      { x: 0, y: -5, justification: 'Left', text: 'lt' },
      { x: 50, y: 25, justification: 'Center', text: 'ct' },
    ],
    pins: [{ x: 50, y: 0, justification: 'NONE', offset: 0, properties: {} }],
  };
}

describe('renderSymbolPreview (Task 27)', () => {
  it('renders geometry primitives (line/rect/ellipse/path) + TEXTs', () => {
    const svg = svgHost();
    renderSymbolPreview(previewAsy(), svg);

    const vp = viewport(svg);
    expect(vp.querySelectorAll('line')).toHaveLength(1);
    expect(vp.querySelectorAll('rect')).toHaveLength(1);
    expect(vp.querySelectorAll('ellipse')).toHaveLength(1);
    expect(vp.querySelectorAll('path')).toHaveLength(1);
    const texts = Array.from(vp.querySelectorAll('text'));
    expect(texts).toHaveLength(2);
    expect(texts.map((t) => t.textContent)).toEqual(['lt', 'ct']);
  });

  it('TEXTs: no rotation transform (no `<g transform>` wrapper), non-bold, textColor', () => {
    const svg = svgHost();
    renderSymbolPreview(previewAsy(), svg, { ...noToggles, fontBold: true });

    for (const t of Array.from(svg.querySelectorAll('text'))) {
      // Standalone `<text>` directly in the viewport — no upright `<g>` wrapper.
      expect(t.parentElement).toBe(viewport(svg));
      expect(t.getAttribute('transform') ?? '').not.toContain('rotate');
      // Non-bold as in the schematic (Task 11), even when config is `fontBold`.
      expect(t).toEqualAttribute('font-weight', 'normal');
      expect(t).toEqualAttribute('fill', defaultConfig.textColor);
      expect(t).toEqualAttribute('dominant-baseline', 'central');
    }
    // Anchor mapping as in the schematic.
    expect(Array.from(svg.querySelectorAll('text')).map((t) => t.getAttribute('text-anchor')))
      .toEqual(['start', 'middle']);
    // Pins are not rendered in the preview.
    expect(svg.querySelectorAll('circle')).toHaveLength(0);
  });

  it('viewBox = geometry BBox ± 10 px', () => {
    const svg = svgHost();
    renderSymbolPreview(previewAsy(), svg);
    // BBox: x 0..100, y 0..90 → ±10 → "-10 -10 120 110".
    expect(svg.getAttribute('viewBox')).toBe('-10 -10 120 110');
  });

  it('without geometry → viewBox 100×100 (0 0 100 100)', () => {
    const empty: AsySymbol = {
      version: '4',
      symbolType: 'CELL',
      properties: {},
      windows: [],
      graphics: [],
      texts: [{ x: 0, y: 0, justification: 'Left', text: 'nur-text' }],
      pins: [],
    };
    const svg = svgHost();
    renderSymbolPreview(empty, svg);
    expect(svg.getAttribute('viewBox')).toBe('0 0 100 100');
    expect(svg.querySelectorAll('text')).toHaveLength(1);
  });

  it('colors/stroke width from the passed config (not hardcoded)', () => {
    const cfg: RenderConfig = {
      ...noToggles,
      symbolColor: '#123456',
      penThickness: 2.5,
      textColor: '#654321',
      fontFamily: 'Verdana',
      fontSize: 14,
    };
    const svg = svgHost();
    renderSymbolPreview(previewAsy(), svg, cfg);

    for (const p of Array.from(svg.querySelectorAll('line, rect, ellipse, path'))) {
      expect(p).toEqualAttribute('stroke', cfg.symbolColor);
      expect(p).toEqualAttribute('stroke-width', '2.5');
    }
    for (const t of Array.from(svg.querySelectorAll('text'))) {
      expect(t).toEqualAttribute('fill', cfg.textColor);
      expect(t).toEqualAttribute('font-family', 'Verdana');
      expect(t).toEqualAttribute('font-size', '14');
    }
  });

  it('second calls replace the host content (no accumulating)', () => {
    const svg = svgHost();
    renderSymbolPreview(previewAsy(), svg);
    renderSymbolPreview(previewAsy(), svg);
    expect(svg.children).toHaveLength(1); // only child: viewport `<g>`
    expect(viewport(svg).querySelectorAll('rect')).toHaveLength(1);
  });
});
