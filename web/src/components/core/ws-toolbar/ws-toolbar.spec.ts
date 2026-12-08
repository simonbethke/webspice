import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { WsToolbar, ToolbarMenu } from './ws-toolbar';

/**
 * Task 44 (docs „Required test cases" → „From Task 44"): unit tests for
 * the menu bar component — rendering, open/close (toggle, outside click,
 * Escape gate), the `menu-action` payload, separator/disabled items and
 * the prop-change re-render (language switch / disabled sync).
 */

/** Synthetic menu model (no viewer, no i18n — plain labels). */
const MENUS: ToolbarMenu[] = [
  {
    name: 'file',
    label: 'Datei',
    items: [
      { action: 'open', label: 'Öffnen…' },
      { action: 'open-symbol', label: 'Symbol öffnen…' },
      { separator: true },
      { action: 'settings', label: 'Einstellungen…' },
    ],
  },
  { name: 'empty', label: 'Leer', items: [] },
  {
    name: 'sim',
    label: 'Simulation',
    items: [{ action: 'run', label: 'Starten', disabled: true }],
  },
];

async function makePage(menus: ToolbarMenu[] = MENUS): Promise<SpecPage> {
  const page = await newSpecPage({
    components: [WsToolbar],
    html: `<ws-toolbar></ws-toolbar>`,
  });
  const el = page.root as HTMLElement & WsToolbar;
  el.menus = menus;
  await page.waitForChanges();
  return page;
}

function shadow(page: SpecPage): ShadowRoot {
  const root = page.root!.shadowRoot;
  if (root === null) throw new Error('shadow root not found');
  return root;
}

function titles(page: SpecPage): HTMLElement[] {
  return Array.from(shadow(page).querySelectorAll<HTMLElement>('.menu-title'));
}

function titleOf(page: SpecPage, name: string): HTMLButtonElement {
  const btn = shadow(page).querySelector<HTMLButtonElement>(
    `.menu-title[data-menu-name="${name}"]`
  );
  if (btn === null) throw new Error(`menu title "${name}" not found`);
  return btn;
}

function panelOf(page: SpecPage, name: string): HTMLElement {
  const panel = shadow(page).querySelector<HTMLElement>(
    `[data-menu-panel="${name}"]`
  );
  if (panel === null) throw new Error(`menu panel "${name}" not found`);
  return panel;
}

/** Item button by label within a panel. */
function itemOf(page: SpecPage, menu: string, label: string): HTMLButtonElement {
  const btn = Array.from(
    panelOf(page, menu).querySelectorAll<HTMLButtonElement>('.menu-item')
  ).find((b) => b.textContent?.trim() === label);
  if (btn === undefined) throw new Error(`menu item "${label}" not found`);
  return btn;
}

/** Escape `keydown` directly on `document` (mock realm: `Event` + `key`
 *  field; `KeyboardEvent` does not exist in the mock DOM world). */
function pressEscape(): void {
  const ev = new Event('keydown');
  (ev as Event & { key?: string }).key = 'Escape';
  document.dispatchEvent(ev);
}

/** Collects `menu-action` events fired on the host. */
function listen(page: SpecPage): CustomEvent[] {
  const events: CustomEvent[] = [];
  page.root!.addEventListener('menu-action', (ev) => {
    events.push(ev as CustomEvent);
  });
  return events;
}

describe('ws-toolbar', () => {
  it('renders one title per menu (in order) with a panel each', async () => {
    const page = await makePage();
    expect(titles(page).map((b) => b.textContent?.trim())).toEqual([
      'Datei',
      'Leer',
      'Simulation',
    ]);
    expect(panelOf(page, 'file').hidden).toBe(true);
    expect(panelOf(page, 'empty').hidden).toBe(true);
    expect(panelOf(page, 'sim').hidden).toBe(true);
  });

  it('renders separator rows (no button) and disabled items', async () => {
    const page = await makePage();
    const filePanel = panelOf(page, 'file');
    const separators = filePanel.querySelectorAll('.menu-separator');
    expect(separators.length).toBe(1);
    expect((separators[0] as HTMLElement).getAttribute('aria-hidden')).toBe(
      'true'
    );
    // Three item buttons (open/open-symbol/settings) — the separator is
    // an `<li>`, not a button.
    expect(filePanel.querySelectorAll('button.menu-item').length).toBe(3);
    const run = itemOf(page, 'sim', 'Starten');
    // The `disabled` attribute is the source of truth (the mock DOM has no
    // reflected `disabled` property; a real browser reflects it natively).
    expect(run.hasAttribute('disabled')).toBe(true);
  });

  it('title click opens the panel (others stay hidden); a second title switches', async () => {
    const page = await makePage();
    titleOf(page, 'file').click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
    expect(panelOf(page, 'empty').hidden).toBe(true);
    expect(panelOf(page, 'sim').hidden).toBe(true);
    // Switching: the file panel closes, the sim panel opens.
    titleOf(page, 'sim').click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(true);
    expect(panelOf(page, 'sim').hidden).toBe(false);
  });

  it('title click toggles the menu (open → closed → open)', async () => {
    const page = await makePage();
    const title = titleOf(page, 'file');
    title.click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
    title.click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(true);
    title.click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
  });

  it('a menu without items opens as an empty panel', async () => {
    const page = await makePage();
    titleOf(page, 'empty').click();
    await page.waitForChanges();
    const panel = panelOf(page, 'empty');
    expect(panel.hidden).toBe(false);
    expect(panel.children.length).toBe(0);
  });

  it('click outside the toolbar closes the open menu', async () => {
    const page = await makePage();
    titleOf(page, 'file').click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
    // A click on `document.body` (outside the host) → close.
    document.body.click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(true);
  });

  it('Escape closes the open menu (escapeClose default true)', async () => {
    const page = await makePage();
    titleOf(page, 'file').click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
    pressEscape();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(true);
  });

  it('Escape does nothing while escapeClose is false (viewer chain gate)', async () => {
    const page = await makePage();
    const el = page.root as HTMLElement & WsToolbar;
    el.escapeClose = false;
    await page.waitForChanges();
    titleOf(page, 'file').click();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
    pressEscape();
    await page.waitForChanges();
    expect(panelOf(page, 'file').hidden).toBe(false);
  });

  it('clicking an enabled item fires menu-action with detail.action and closes the menu', async () => {
    const page = await makePage();
    const events = listen(page);
    titleOf(page, 'file').click();
    await page.waitForChanges();
    itemOf(page, 'file', 'Einstellungen…').click();
    await page.waitForChanges();
    expect(events.length).toBe(1);
    expect((events[0].detail as { action: string }).action).toBe('settings');
    // The menu closed itself (before the dispatch).
    expect(panelOf(page, 'file').hidden).toBe(true);
    // The event bubbles and is composed (reaches the viewer).
    expect(events[0].bubbles).toBe(true);
    expect(events[0].composed).toBe(true);
  });

  it('a disabled item fires nothing (guard), even on a synthetic click', async () => {
    const page = await makePage();
    const events = listen(page);
    titleOf(page, 'sim').click();
    await page.waitForChanges();
    const run = itemOf(page, 'sim', 'Starten');
    run.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await page.waitForChanges();
    expect(events.length).toBe(0);
    // The menu stays open (the item did not act).
    expect(panelOf(page, 'sim').hidden).toBe(false);
  });

  it('rebuilding the menus prop re-renders the labels and keeps the open state', async () => {
    const page = await makePage();
    titleOf(page, 'file').click();
    await page.waitForChanges();
    // Language switch simulation: new labels, same structure.
    const el = page.root as HTMLElement & WsToolbar;
    el.menus = [
      {
        name: 'file',
        label: 'File',
        items: [
          { action: 'open', label: 'Open…' },
          { action: 'open-symbol', label: 'Open Symbol…' },
          { separator: true },
          { action: 'settings', label: 'Settings…' },
        ],
      },
      { name: 'empty', label: 'Edit', items: [] },
      {
        name: 'sim',
        label: 'Simulate',
        items: [{ action: 'run', label: 'Run .op analysis', disabled: false }],
      },
    ];
    await page.waitForChanges();
    expect(titles(page).map((b) => b.textContent?.trim())).toEqual([
      'File',
      'Edit',
      'Simulate',
    ]);
    // The open state survived the re-render.
    expect(panelOf(page, 'file').hidden).toBe(false);
    expect(itemOf(page, 'file', 'Settings…').hasAttribute('disabled')).toBe(
      false
    );
    expect(
      itemOf(page, 'sim', 'Run .op analysis').hasAttribute('disabled')
    ).toBe(false);
  });
});