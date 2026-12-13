import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { TabBarItem, WsTabBar } from './ws-tab-bar';

/**
 * Task 56 (docs „Required test cases" → „From Task 56"): unit tests for
 * the declarative tab bar — main + result tabs from the props, the
 * active class, the `tab-activate`/`tab-close` payloads, the ✕ label
 * and the label sync on a language change (prop sync).
 */

/** Synthetic result tabs (texts already resolved). */
const TABS: TabBarItem[] = [
  { id: 'job-1', label: 'Ergebnis 1' },
  { id: 'job-2', label: 'Ergebnis 2' },
];

async function makePage(
  props: Partial<{
    mainLabel: string;
    tabs: TabBarItem[];
    activeTab: string;
    closeLabel: string;
  }> = {}
): Promise<SpecPage> {
  const page = await newSpecPage({
    components: [WsTabBar],
    html: `<ws-tab-bar></ws-tab-bar>`,
  });
  const el = page.root as HTMLElement & WsTabBar;
  el.mainLabel = props.mainLabel ?? 'Schaltung.asc';
  el.tabs = props.tabs ?? TABS;
  el.activeTab = props.activeTab ?? 'main';
  el.closeLabel = props.closeLabel ?? 'Schließen';
  await page.waitForChanges();
  return page;
}

function shadow(page: SpecPage): ShadowRoot {
  const root = page.root!.shadowRoot;
  if (root === null) throw new Error('shadow root not found');
  return root;
}

/** Collects the tab events fired on the host. */
function listen(page: SpecPage): {
  activate: CustomEvent[];
  close: CustomEvent[];
} {
  const activate: CustomEvent[] = [];
  const close: CustomEvent[] = [];
  page.root!.addEventListener('tab-activate', (ev) => {
    activate.push(ev as CustomEvent);
  });
  page.root!.addEventListener('tab-close', (ev) => {
    close.push(ev as CustomEvent);
  });
  return { activate, close };
}

describe('ws-tab-bar', () => {
  it('renders the main tab + one `.tab` per result tab from the props', async () => {
    const page = await makePage();
    expect(shadow(page).querySelectorAll('.tab').length).toBe(3);
    expect(
      shadow(page).querySelector('[data-tab="main"] .tab-label')?.textContent
    ).toBe('Schaltung.asc');
    expect(
      shadow(page).querySelector('[data-tab="job-1"] .tab-label')?.textContent
    ).toBe('Ergebnis 1');
    expect(
      shadow(page).querySelector('[data-tab="job-2"] .tab-label')?.textContent
    ).toBe('Ergebnis 2');
    // The main tab is the only editable one — no ✕ button.
    expect(shadow(page).querySelector('[data-tab="main"] .tab-close')).toBeNull();
  });

  it('`.tab--active` lands on the active tab only', async () => {
    const page = await makePage({ activeTab: 'job-2' });
    expect(
      shadow(page).querySelector('[data-tab="job-2"]')!.classList.contains(
        'tab--active'
      )
    ).toBe(true);
    expect(
      shadow(page).querySelector('[data-tab="main"]')!.classList.contains(
        'tab--active'
      )
    ).toBe(false);
    expect(
      shadow(page).querySelector('[data-tab="job-1"]')!.classList.contains(
        'tab--active'
      )
    ).toBe(false);
  });

  it('the label click fires `tab-activate` with `{ id }`', async () => {
    const page = await makePage();
    const events = listen(page);
    shadow(page)
      .querySelector<HTMLButtonElement>('[data-tab-activate="job-1"]')!
      .click();
    shadow(page)
      .querySelector<HTMLButtonElement>('[data-tab-activate="main"]')!
      .click();
    expect(events.activate.length).toBe(2);
    expect(events.activate[0].detail).toEqual({ id: 'job-1' });
    expect(events.activate[1].detail).toEqual({ id: 'main' });
    expect(events.close.length).toBe(0);
  });

  it('the ✕ button fires `tab-close` with `{ id }` and carries `closeLabel`', async () => {
    const page = await makePage();
    const events = listen(page);
    const closeBtn = shadow(page).querySelector<HTMLButtonElement>(
      '[data-tab-close="job-1"]'
    )!;
    expect(closeBtn.getAttribute('aria-label')).toBe('Schließen');
    closeBtn.click();
    expect(events.close.length).toBe(1);
    expect(events.close[0].detail).toEqual({ id: 'job-1' });
    expect(events.activate.length).toBe(0);
  });

  it('new props (language change) re-render the labels (prop sync)', async () => {
    const page = await makePage();
    const el = page.root as HTMLElement & WsTabBar;
    el.mainLabel = 'Plan';
    el.tabs = [{ id: 'job-1', label: 'Result 1' }];
    el.closeLabel = 'Close';
    await page.waitForChanges();
    expect(
      shadow(page).querySelector('[data-tab="main"] .tab-label')?.textContent
    ).toBe('Plan');
    expect(
      shadow(page).querySelector('[data-tab="job-1"] .tab-label')?.textContent
    ).toBe('Result 1');
    expect(shadow(page).querySelector('[data-tab="job-2"]')).toBeNull();
  });
});