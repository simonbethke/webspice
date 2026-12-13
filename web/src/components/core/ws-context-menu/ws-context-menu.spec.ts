import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { ContextMenuItem, WsContextMenu } from './ws-context-menu';

/**
 * Task 56 (docs „Required test cases" → „From Task 56"): unit tests for
 * the context menu — `openAt(x, y, items)` renders one entry per item
 * (label + order, fixed position at the coordinates); selecting an entry
 * fires `context-select` `{ id }` and closes; outside `pointerdown`
 * closes; Escape closes (only while open); `close()` closes; the
 * viewport clamp keeps the menu inside (stubbed menu size; no clamp
 * without layout, e. g. jsdom).
 */

/** jsdom viewport (read dynamically — the spec window is not a fixed
 *  size; verified 1366×768). */
const VIEW_W = window.innerWidth;
const VIEW_H = window.innerHeight;

const ITEMS: ContextMenuItem[] = [
  { id: 'zoom-fit', label: 'Zoom to fit view' },
  { id: 'other', label: 'Anderer Eintrag' },
];

async function makePage(): Promise<SpecPage> {
  return newSpecPage({
    components: [WsContextMenu],
    html: `<ws-context-menu></ws-context-menu>`,
  });
}

/** Menu host with the Stencil methods. */
type MenuEl = HTMLElement & WsContextMenu;

/** Menu container inside the shadow root (null while closed). */
function menuOf(page: SpecPage): HTMLElement | null {
  const root = page.root!.shadowRoot;
  if (root === null) return null;
  return root.querySelector<HTMLElement>('.context-menu');
}

/** Entry buttons inside the menu (in DOM order). */
function entriesOf(menu: HTMLElement): HTMLButtonElement[] {
  return Array.from(menu.querySelectorAll('button'));
}

describe('ws-context-menu', () => {
  it('`openAt(x, y, items)` renders one entry per item (label + order, fixed position)', async () => {
    const page = await makePage();
    // Closed initially.
    expect(menuOf(page)).toBeNull();
    const el = page.root as MenuEl;
    await el.openAt(10, 20, ITEMS);
    await page.waitForChanges();
    const menu = menuOf(page);
    expect(menu).not.toBeNull();
    // Fixed position at the coordinates.
    expect(menu!.style.left).toBe('10px');
    expect(menu!.style.top).toBe('20px');
    // One entry per item — label + order.
    expect(
      entriesOf(menu!).map((b) => b.textContent)
    ).toEqual(['Zoom to fit view', 'Anderer Eintrag']);
    // Separator contract.
    expect(menu!.getAttribute('role')).toBe('menu');
    expect(entriesOf(menu!).every((b) => b.getAttribute('role') === 'menuitem')).toBe(
      true
    );
  });

  it('selecting an entry fires `context-select` `{ id }` and closes', async () => {
    const page = await makePage();
    const el = page.root as MenuEl;
    const events: CustomEvent[] = [];
    page.root!.addEventListener('context-select', (ev) => {
      events.push(ev as CustomEvent);
    });
    await el.openAt(5, 5, ITEMS);
    await page.waitForChanges();
    // Second entry → `other`.
    entriesOf(menuOf(page)!)[1].dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ id: 'other' });
    // Selection closes the menu.
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
  });

  it('outside `pointerdown` closes; a pointerdown INSIDE the menu keeps it open', async () => {
    const page = await makePage();
    const el = page.root as MenuEl;
    await el.openAt(5, 5, ITEMS);
    await page.waitForChanges();
    // Inside (the target retargets to the host across the shadow
    // boundary) → stays open.
    const menu = menuOf(page)!;
    menu.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await page.waitForChanges();
    expect(menuOf(page)).not.toBeNull();
    // Outside → closes.
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
  });

  it('retargeting regression: a pointerdown on a menu ITEM keeps the menu open (checks `composedPath()[0]`, not the retargeted `target`)', async () => {
    // Real browser: a click on a menu item retargets the document-level
    // event — `ev.target` is the consumer host (e. g. `<app-root>`),
    // while `composedPath()[0]` stays the clicked node inside the menu
    // shadow root. The old `el.contains(ev.target)` check was false for
    // the retargeted host and closed the menu on the item's
    // pointerdown, before the `click` could select the entry (2026-12-13
    // user report). jsdom does not retarget → stub both fields.
    const page = await makePage();
    const el = page.root as MenuEl;
    await el.openAt(5, 5, ITEMS);
    await page.waitForChanges();
    const item = entriesOf(menuOf(page)!)[0];
    const ev = new Event('pointerdown', { bubbles: true, composed: true });
    Object.defineProperty(ev, 'target', { value: el });
    Object.defineProperty(ev, 'composedPath', { value: () => [item] });
    document.dispatchEvent(ev);
    await page.waitForChanges();
    expect(menuOf(page)).not.toBeNull();
    // A genuinely outside pointerdown (path starts outside the menu)
    // still closes.
    const outside = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(outside, 'composedPath', {
      value: () => [document.body],
    });
    document.dispatchEvent(outside);
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
  });

  it('Escape closes — only while open (while closed the component intercepts nothing)', async () => {
    const page = await makePage();
    const el = page.root as MenuEl;
    // Closed: Escape does nothing (no listener, no error).
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
    // Open: Escape closes.
    await el.openAt(5, 5, ITEMS);
    await page.waitForChanges();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
    // Closed again: a second Escape stays harmless.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
  });

  it('`close()` closes programmatically (idempotent)', async () => {
    const page = await makePage();
    const el = page.root as MenuEl;
    await el.openAt(5, 5, ITEMS);
    await page.waitForChanges();
    expect(menuOf(page)).not.toBeNull();
    await el.close();
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
    // Idempotent while closed.
    await el.close();
    await page.waitForChanges();
    expect(menuOf(page)).toBeNull();
  });

  it('the viewport clamp keeps the menu inside (stubbed menu size)', async () => {
    // Stub the menu size (the spec environment reports no layout →
    // `undefined` → no clamp without the stub). The original descriptors
    // may be absent — restore with `delete` in that case (otherwise the
    // stub leaks into the following tests).
    const stubWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetWidth'
    );
    const stubHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetHeight'
    );
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      value: 160,
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      value: 120,
    });
    try {
      const page = await makePage();
      const el = page.root as MenuEl;
      // Far bottom-right: clamped to (innerWidth − 160, innerHeight − 120).
      // (Each `openAt` builds a fresh menu div — re-query after every
      // open.)
      await el.openAt(VIEW_W - 24, VIEW_H - 24, ITEMS);
      await page.waitForChanges();
      let menu = menuOf(page)!;
      expect(menu.style.left).toBe(`${VIEW_W - 160}px`);
      expect(menu.style.top).toBe(`${VIEW_H - 120}px`);
      // Negative coordinates clamp to 0.
      await el.openAt(-50, -50, ITEMS);
      await page.waitForChanges();
      menu = menuOf(page)!;
      expect(menu.style.left).toBe('0px');
      expect(menu.style.top).toBe('0px');
      // Inside the viewport: untouched.
      await el.openAt(300, 300, ITEMS);
      await page.waitForChanges();
      menu = menuOf(page)!;
      expect(menu.style.left).toBe('300px');
      expect(menu.style.top).toBe('300px');
    } finally {
      // Restore the spec defaults (absent descriptor → delete).
      if (stubWidth !== undefined) {
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', stubWidth);
      } else {
        delete (HTMLElement.prototype as unknown as { offsetWidth?: number })
          .offsetWidth;
      }
      if (stubHeight !== undefined) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', stubHeight);
      } else {
        delete (HTMLElement.prototype as unknown as { offsetHeight?: number })
          .offsetHeight;
      }
    }
  });

  it('no clamp without layout (spec: no measurable menu size → the coordinates stay)', async () => {
    const page = await makePage();
    const el = page.root as MenuEl;
    // The spec environment reports no measurable size (0/undefined) → no
    // clamp (the docs: "no layout in jsdom → no clamp").
    await el.openAt(VIEW_W - 24, VIEW_H - 24, ITEMS);
    await page.waitForChanges();
    const menu = menuOf(page)!;
    expect(menu.style.left).toBe(`${VIEW_W - 24}px`);
    expect(menu.style.top).toBe(`${VIEW_H - 24}px`);
  });
});