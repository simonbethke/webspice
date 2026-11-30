/**
 * Viewport-Mathematik des `<schematic-viewer>` (Task 17).
 *
 * Reines Modell — kein DOM, keine Browser-Globals:
 *   screen = S * (k * x + t)
 * mit `S` = CTM-Skala (Client-Pixel pro viewBox-Einheit), `k` = Zoom-Faktor,
 * `t` = Translation in viewBox-Einheiten. Alle Funktionen dieser Datei
 * arbeiten in **viewBox-Einheiten** (vor dem Viewport-Transform, nach dem
 * `svg.getScreenCTM()`-Mapping).
 *
 * Konsequenzen (docs „Verhalten" → Pan/Zoom, „Required test cases"):
 * - Pan 1:1 mit der Maus bei **jedem** `k`: ein Mausegang `Δclient` (px)
 *   verschiebt `t` um `Δclient / S` — unabhängig von `k` (weil der
 *   Transform `screen = S*(k*x + t)` ist).
 * - Zoom mit Anker `r` (Punkt unter dem Cursor in viewBox-Einheiten):
 *   der invariant ist: `(r - t) / k` bleibt gleich über alle
 *   Zoom-Schritte   ⇒   `t' = r - (k1/k0) * (r - t0)`.
 * - 1:1/Fit: der Content-Mittelpunkt `cc` soll in den viewBox-
 *   Mittelpunkt wandern: `t = vbCenter - k * cc`.
 */

export const MIN_K = 0.1;
export const MAX_K = 50;

export interface Point {
  x: number;
  y: number;
}

/** viewBox-Eckpunkt + Ausdehnung (in viewBox-Einheiten). */
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Klemmt den Zoom-Faktor auf `[MIN_K, MAX_K]`; nicht-finite Werte
 * (NaN/±Infinity) werden auf 1 normalisiert, damit `transform` nie
 * `NaN`-haltig wird (Viewport-Bruch).
 */
export function clampK(k: number): number {
  if (!Number.isFinite(k)) return 1;
  return Math.min(MAX_K, Math.max(MIN_K, k));
}

/**
 * Pan-Delta: Mausegang in Client-Pixel → Translation-Delta in
 * viewBox-Einheiten. `pxPerUnit` = Client-Pixel pro viewBox-Einheit
 * (Skala aus `svg.getScreenCTM()`, z. B. `Math.hypot(ctm.a, ctm.c)`).
 *
 * Unabhängig vom aktuellen Zoom-Faktor: das Ergebnis wird DIREKT in
 * `t` addiert (siehe Modell-Formel oben) ⇒ 1:1 bei jedem `k`.
 */
export function panDelta(
  dxClientPx: number,
  dyClientPx: number,
  pxPerUnit: number
): Point {
  const s = pxPerUnit > 0 ? pxPerUnit : 1;
  return { x: dxClientPx / s, y: dyClientPx / s };
}

/**
 * Neues Translation-Ziel `t'` für Zoom `k0 → k1` bei festem Anker `r`
 * (beide in viewBox-Einheiten): `t' = r - (k1/k0)·(r - t0)` — erhält
 * die Invariante `(r - t)/k` (Wheel-Zoom hält den Cursor-Punkt fix).
 */
export function zoomTarget(
  t0: Point,
  k0: number,
  k1: number,
  r: Point
): Point {
  const ratio = k1 / k0;
  return {
    x: r.x - ratio * (r.x - t0.x),
    y: r.y - ratio * (r.y - t0.y),
  };
}

/**
 * Neue Translation `t'` für einen 2-Finger-Pinch-Schritt (Task 21),
 * Zoom `k0 → k1`, wobei der Mittelpunkt der beiden Pointer von
 * `prevMid` nach `mid` wandert (beide in viewBox-Einheiten):
 * `t' = mid − (k1/k0)·(prevMid − t)` — erhält die Invariante „der
 * Content-Punkt unter dem alten Mittelpunkt bleibt unter dem neuen"
 * (Zoom hält den Mittelpunkt fix; eine Mittelpunkts-Verschiebung ist
 * ein 1:1-Pan). `k0`/`k1` werden hier über `clampK()` normalisiert
 * (nicht-finit → 1); `k1` ist außen normalerweise bereits geklemmt
 * (der Anker gilt dann für den tatsächlich geklemmten Verhältniswert).
 */
export function pinchStep(
  t: Point,
  k0: number,
  prevMid: Point,
  mid: Point,
  k1: number
): Point {
  const ratio = clampK(k1) / clampK(k0);
  return {
    x: mid.x - ratio * (prevMid.x - t.x),
    y: mid.y - ratio * (prevMid.y - t.y),
  };
}

/**
 * Translation, die den Content-Punkt `(ccx, ccy)` auf den viewBox-
 * Mittelpunkt `(vbCx, vbCy)` bei Zoom `k` bringt: `t = vbCenter - k·cc`.
 */
export function centerContent(
  vbCx: number,
  vbCy: number,
  k: number,
  ccx: number,
  ccy: number
): Point {
  return { x: vbCx - k * ccx, y: vbCy - k * ccy };
}

/**
 * Zoom-Faktor, der die Box `box` (Breite/Höhe in Content-Einheiten) in
 * den viewBox `vb` möglichst groß einpaßt: `min(vb.w/cw, vb.h/ch)`.
 * Degenerate Boxes (Breite/Höhe ≤ 0) werden als 1×1 behandelt (kein
 * NaN). Ergebnis vorher klemmen mit `clampK()`.
 */
export function fitZoom(
  vb: ViewBox,
  box: { w: number; h: number }
): number {
  const cw = box.w > 0 ? box.w : 1;
  const ch = box.h > 0 ? box.h : 1;
  return Math.min(vb.w / cw, vb.h / ch);
}

/** Rand des Plan-Grids um die sichtbare Weltregion, pro Seite (2026-11-29). */
export const GRID_MARGIN = 0.25;

/** Rechteck (x/y oben-linke Ecke, w/h Ausdehnung), Welt-Einheiten. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Bounds des Plan-Grids (User-Request 2026-11-29: Grid soll „weiter"
 * und „beim Zoomen und Panning mit dem Plan mitwandern").
 *
 * Sichtbare Weltregion aus dem Modell `screen = S·(k·x + t)`:
 * `x_welt = (x_vb − t) / k`. Das Grid-Rechteck ist diese Region
 * (die *sichtbare* viewBox-Region — bei `preserveAspectRatio`
 * `xMidYMid meet` kann sie größer sein als das gesetzte `viewBox`,
 * s. `visibleViewBox` — minus `t`, geteilt durch `k`) plus je 25 %
 * Rand an jeder Seite (`GRID_MARGIN`) — das Grid reicht also in
 * jeder Zoomstufe
 * über den sichtbaren Ausschnitt hinaus. Da der Grid-`<rect>` im
 * Viewport-`<g>` liegt (dasselbe Transform wie der Plan), wandert er
 * automatisch mit; diese Funktion liefert nur die (statischen)
 * Welt-Bounds.
 *
 * Pure; nicht-finite Eingaben (NaN/±Infinity, `k ≤ 0`) werden auf
 * endliche Werte normalisiert (respektive `k = 1`), damit das
 * Rechteck nie NaN-haltig wird.
 */
export function gridRect(vb: ViewBox, t: Point, k: number): Rect {
  const kf = Number.isFinite(k) && k > 0 ? k : 1;
  const vbx = finite(vb.x);
  const vby = finite(vb.y);
  const vw = finite(vb.w);
  const vh = finite(vb.h);
  const tx = finite(t.x);
  const ty = finite(t.y);
  const x0 = (vbx - tx) / kf;
  const y0 = (vby - ty) / kf;
  const w = vw / kf;
  const h = vh / kf;
  const mx = w * GRID_MARGIN;
  const my = h * GRID_MARGIN;
  return { x: x0 - mx, y: y0 - my, w: w + 2 * mx, h: h + 2 * my };
}

/**
 * Sichtbare viewBox-Region unter `preserveAspectRatio="xMidYMid
 * meet"` (Task 30: Hintergrund-Grid deckt die gesamte Canvas-Fläche):
 * weicht das Element-Seitenverhältnis (`ew`×`eh`, Client-Pixel) vom
 * viewBox-Seitenverhältnis ab, zeigt das Element in der längeren
 * Dimension **mehr** als das gesetzte `viewBox` (Letterbox). Das
 * Ergebnis ist die tatsächlich sichtbare Region — das viewBox in der
 * lockeren Dimension vergrößert, auf beiden Achsen zentriert.
 *
 * Skala `s = min(ew/vw, eh/vh)`; sichtbare Ausdehnung `ew/s` (Breite)
 * bzw. `eh/s` (Höhe), Offset je `(sichtbar − vb) / 2` pro Achse.
 * Gleiches Seitenverhältnis → `vb` unverändert (gleiche Werte).
 *
 * Fallback (Element- oder viewBox-Größe nicht-finit oder ≤ 0, z. B.
 * jsdom ohne Layout): `vb` unverändert zurückgeben (altes Verhalten,
 * keine NaN-Propagation).
 */
export function visibleViewBox(vb: ViewBox, ew: number, eh: number): ViewBox {
  const vbx = finite(vb.x);
  const vby = finite(vb.y);
  const vw = finite(vb.w);
  const vh = finite(vb.h);
  if (
    !Number.isFinite(ew) ||
    !Number.isFinite(eh) ||
    ew <= 0 ||
    eh <= 0 ||
    vw <= 0 ||
    vh <= 0
  ) {
    return { x: vbx, y: vby, w: vw, h: vh };
  }
  const s = Math.min(ew / vw, eh / vh);
  if (!Number.isFinite(s) || s <= 0) {
    return { x: vbx, y: vby, w: vw, h: vh };
  }
  const visW = ew / s;
  const visH = eh / s;
  return {
    x: vbx - (visW - vw) / 2,
    y: vby - (visH - vh) / 2,
    w: visW,
    h: visH,
  };
}

/** Nicht-finite Zahlen auf `0` normalisieren (keine NaN-Propagation). */
function finite(v: number): number {
  return Number.isFinite(v) ? v : 0;
}
