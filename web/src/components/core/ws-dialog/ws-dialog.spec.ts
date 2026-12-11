import { newSpecPage } from '@stencil/core/testing';
import { WsDialog } from './ws-dialog';

/**
 * Runtime host element: the Stencil props (from `WsDialog`) plus the DOM
 * members (`shadowRoot`, `hasAttribute`, `addEventListener`, …) that
 * `page.root` is typed as.
 */
type DialogHost = WsDialog & HTMLElement;

/**
 * Component-level tests for the shared dialog overlay (Task 43).
 *
 * The viewer keeps state logic (which dialog is open) and the Escape chain;
 * the component only renders, closes itself on ✕/Escape and drags its card.
 */

async function createDialog(attrs = '', inner = ''): Promise<any> {
  const page = await newSpecPage({
    components: [WsDialog],
    html: `<ws-dialog ${attrs}>${inner}</ws-dialog>`,
  });
  return page;
}

function press(el: Element, type: string, init: Record<string, number> = {}): void {
  const ev = Object.assign(new Event(type, { bubbles: true, composed: true }), init);
  el.dispatchEvent(ev);
}

function escape(page: any): void {
  const ev = Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' });
  page.doc.dispatchEvent(ev);
}

describe('ws-dialog', () => {
  it('is closed by default and reflects `open` to the attribute', async () => {
    const page = await createDialog();
    const el = page.root as DialogHost;
    expect(el.open).toBe(false);
    expect(el.hasAttribute('open')).toBe(false);
    el.open = true;
    await page.waitForChanges();
    expect(el.hasAttribute('open')).toBe(true);
  });

  it('renders header with title and aria-labelledby pointing at it', async () => {
    const page = await createDialog('dialog-title="Einstellungen"');
    const el = page.root as DialogHost;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.querySelector('.dialog-title')?.textContent).toBe('Einstellungen');
    expect(el.shadowRoot.querySelector('.card')?.getAttribute('aria-labelledby')).toBe(
      header.querySelector('.dialog-title')?.id,
    );
  });

  it('re-renders the header on an imperative dialogTitle update', async () => {
    const page = await createDialog();
    const el = page.root as DialogHost;
    el.dialogTitle = 'A';
    await page.waitForChanges();
    expect(el.shadowRoot.querySelector('.dialog-title')?.textContent).toBe('A');
    el.dialogTitle = 'B';
    await page.waitForChanges();
    expect(el.shadowRoot.querySelector('.dialog-title')?.textContent).toBe('B');
  });

  it('shows the ✕ only with closable and fires dialog-close on click', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.closeLabel = 'Schließen';
    expect(el.shadowRoot.querySelector('.dialog-close-x')).toBeNull();
    el.closable = true;
    await page.waitForChanges();
    const x = el.shadowRoot.querySelector('.dialog-close-x') as HTMLButtonElement;
    expect(x).not.toBeNull();
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    const closed: Event[] = [];
    el.addEventListener('dialog-close', (e) => closed.push(e));
    x.click();
    expect(closed).toHaveLength(1);
    expect(closed[0].bubbles).toBe(true);
    expect(closed[0].composed).toBe(true);
  });

  it('fires dialog-close on Escape only when open and escapeClose', async () => {
    const page = await createDialog();
    const el = page.root as DialogHost;
    const closed: Event[] = [];
    el.addEventListener('dialog-close', (e) => closed.push(e));
    // closed dialog: Escape does nothing
    el.escapeClose = true;
    escape(page);
    expect(closed).toHaveLength(0);
    // open but escapeClose false (viewer keeps chain control): nothing
    el.open = true;
    await page.waitForChanges();
    el.escapeClose = false;
    escape(page);
    expect(closed).toHaveLength(0);
    // topmost chain dialog: Escape closes
    el.escapeClose = true;
    escape(page);
    expect(closed).toHaveLength(1);
  });

  it('drags the card on header pointerdown and stops on pointerup', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    press(header, 'pointerdown', { clientX: 100, clientY: 50, button: 0 });
    expect(card.classList.contains('is-dragging')).toBe(true);
    press(page.win, 'pointermove', { clientX: 130, clientY: 80 });
    expect(card.style.transform).toContain('translate3d(');
    press(page.win, 'pointerup', {});
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('does not start a drag from the ✕ or with a non-primary button', async () => {
    const page = await createDialog('dialog-title="T" closable');
    const el = page.root as DialogHost;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const x = el.shadowRoot.querySelector('.dialog-close-x') as HTMLElement;
    press(x, 'pointerdown', { clientX: 10, clientY: 10, button: 0 });
    expect(card.classList.contains('is-dragging')).toBe(false);
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    press(header, 'pointerdown', { clientX: 10, clientY: 10, button: 1 });
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('ends the drag on pointercancel', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    press(header, 'pointerdown', { clientX: 0, clientY: 0, button: 0 });
    press(page.win, 'pointercancel', {});
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('does not drag when headerDraggable is false', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.headerDraggable = false;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    press(header, 'pointerdown', { clientX: 10, clientY: 10, button: 0 });
    press(page.win, 'pointermove', { clientX: 60, clientY: 60 });
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('clamps the drag so the card stays inside the viewport', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    // jsdom has no layout: fix host and card sizes so the clamp math works.
    Object.defineProperty(el, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(card, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(card, 'clientHeight', { value: 100, configurable: true });
    press(header, 'pointerdown', { clientX: 200, clientY: 150, button: 0 });
    // drag far beyond the bounds: offset must clamp to [0, (host-card)/2]
    press(page.win, 'pointermove', { clientX: 2000, clientY: 2000 });
    const m = card.style.transform.match(
      /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/,
    );
    expect(m).not.toBeNull();
    const x = parseFloat(m[1]);
    const y = parseFloat(m[2]);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(100);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(100);
    press(page.win, 'pointerup', {});
  });

  it('resets the drag offset when the dialog closes', async () => {
    const page = await createDialog('dialog-title="T"');
    const el = page.root as DialogHost;
    el.open = true;
    await page.waitForChanges();
    const card = el.shadowRoot.querySelector('.card') as HTMLElement;
    const header = el.shadowRoot.querySelector('.dialog-header') as HTMLElement;
    press(header, 'pointerdown', { clientX: 100, clientY: 100, button: 0 });
    press(page.win, 'pointermove', { clientX: 140, clientY: 140 });
    press(page.win, 'pointerup', {});
    expect(card.style.transform).not.toBe('');
    el.open = false;
    await page.waitForChanges();
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('projects default and footer slot content', async () => {
    const page = await createDialog(
      'footer',
      '<div data-slot="body">Body</div><div slot="footer" data-slot="foot">Foot</div>',
    );
    const el = page.root;
    expect(el.querySelector('[data-slot="body"]')).not.toBeNull();
    expect(el.querySelector('[data-slot="foot"]')).not.toBeNull();
    const footer = el.shadowRoot.querySelector('.dialog-footer');
    expect(footer).not.toBeNull();
  });
});