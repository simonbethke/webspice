/**
 * Deployment guard (docs section "Deployment", Task 12): the site is
 * served via GitHub Pages under the subpath `/<user>/<repo>/`, so it
 * must not contain any absolute resource references in `index.html`
 * (`src="/…"`, `href="/…"`, `url(/…)`) — only relative paths.
 */
import * as fs from 'fs';
import * as path from 'path';

// __dirname = web/src/  =>  index.html is one level up (web/index.html)
const INDEX_HTML = path.join(__dirname, '..', 'index.html');

/** Catches absolutely referenced resources in HTML/CSS attributes. */
function absoluteResourceRefs(html: string): string[] {
  const patterns = [
    /src\s*=\s*["']\/[^"'>\s]*["']/g,
    /href\s*=\s*["']\/[^"'>\s]*["']/g,
    /url\(\s*["']?\/[^"')]*["']?\s*\)/g,
  ];
  const refs: string[] = [];
  for (const re of patterns) {
    for (const m of html.match(re) ?? []) {
      refs.push(m);
    }
  }
  return refs;
}

describe('deploy/index.html relative paths (GitHub Pages)', () => {
  test('keine absoluten src="/…", href="/…" oder url(/…)-Referenzen', () => {
    const html = fs.readFileSync(INDEX_HTML, 'utf8');
    expect(absoluteResourceRefs(html)).toEqual([]);
  });
});
