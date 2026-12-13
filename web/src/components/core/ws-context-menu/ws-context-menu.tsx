import { Component, Element, Host, Method, h } from '@stencil/core';

/**
 * Task 56 (docs „Context menu component (Task 56)"): generic right-click
 * context menu — **no hardcoded content**. The entries come with each
 * open (`openAt(x, y, items)`); the component knows neither what was
 * clicked nor which actions exist (the consumer decides; the first entry
 * is „Zoom to fit view" — label resolved by the consumer, the component
 * has no text).
 *
 * **Imperative content** (no `@State`, ws-canvas pattern): `openAt()`
 * builds the menu div directly into the shadow root — a state-driven
 * menu would be destroyed by consumer re-renders (the spec environment
 * recreates declarative shadow children on every render; the production
 * diff must not risk it either).
 *
 * Position: fixed at the viewport coordinates `(x, y)`, clamped to the
 * viewport (measured right after the insertion — synchronous layout in
 * the browser; no layout in jsdom/spec → no clamp). Closing: selecting
 * an entry (fires `context-select` `{ id }` + closes), an outside
 * `pointerdown` on the document (inside the host **or its shadow root**
 * keeps the menu open), Escape (`keydown` while open) or `close()`.
 * While open the component consumes Escape itself; when closed it
 * intercepts nothing (not part of the `<app-root>` Escape chain). The
 * consumer suppresses the `contextmenu` default itself and decides
 * **when** to open (e. g. `<ws-plot>` / `<ws-result-panel>` skip the
 * menu when a right-button press just canceled a running drag — Task 57
 * interplay).
 */
export interface ContextMenuItem {
  id: string;
  label: string;
}

@Component({
  tag: 'ws-context-menu',
  styleUrl: 'ws-context-menu.css',
  shadow: true,
})
export class WsContextMenu {
  @Element() el!: HTMLElement;

  /** The menu div inside the shadow root (`null` while closed). */
  private menuEl: HTMLElement | null = null;
  /** The open position (viewport coordinates) — clamp target. */
  private x = 0;
  private y = 0;

  /** Opens the menu at the viewport coordinates `(x, y)` with the given
   *  entries (one entry per item, in order) and clamps it into the
   *  viewport (measured right after the insertion — no layout in
   *  jsdom/spec → no clamp there). Idempotent: re-opening replaces the
   *  open menu. */
  @Method()
  async openAt(x: number, y: number, items: ContextMenuItem[]): Promise<void> {
    const root = this.el.shadowRoot;
    if (root === null) return;
    this.x = x;
    this.y = y;
    // Replace an open menu (re-opening at a new position).
    this.menuEl?.remove();
    const menu = document.createElement('div');
    menu.classList.add('context-menu');
    menu.setAttribute('role', 'menu');
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.classList.add('context-menu-item');
      button.textContent = item.label;
      button.addEventListener('click', (): void => {
        this.el.dispatchEvent(
          new CustomEvent('context-select', {
            bubbles: true,
            composed: true,
            detail: { id: item.id },
          })
        );
        void this.close();
      });
      menu.append(button);
    }
    root.append(menu);
    this.menuEl = menu;
    // The size is measurable now (synchronous layout); jsdom/spec report
    // 0/undefined → no clamp there.
    this.clampIntoViewport();
    document.addEventListener('pointerdown', this.onDocPointerDown);
    document.addEventListener('keydown', this.onDocKeydown);
  }

  /** Closes the menu (programmatic; selection/outside-click/Escape call
   *  the same path). Idempotent while closed. */
  @Method()
  async close(): Promise<void> {
    this.menuEl?.remove();
    this.menuEl = null;
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    document.removeEventListener('keydown', this.onDocKeydown);
  }

  /** Outside click closes — clicks inside the menu keep it open. The
   *  check reads `composedPath()[0]`, **never** `ev.target`: on a click
   *  on a menu item the document listener receives the *retargeted*
   *  target (the consumer host, e. g. `<app-root>`), which made the old
   *  `el.contains(ev.target)` false and closed the menu on the item's
   *  pointerdown — before the `click` could select the entry. Same
   *  pattern as `<ws-toolbar>` `onDocClick`. */
  private onDocPointerDown = (ev: Event): void => {
    const first = ev.composedPath()[0];
    if (first instanceof Node) {
      const root = this.el.shadowRoot;
      const inside =
        first === this.el ||
        this.el.contains(first) ||
        (root !== null && root.contains(first));
      if (inside) return;
    }
    void this.close();
  };

  /** Escape closes (only while open — the listeners exist only then). */
  private onDocKeydown = (ev: Event): void => {
    if ((ev as Event & { key?: string }).key !== 'Escape') return;
    void this.close();
  };

  /** Clamps the menu into the viewport (the size is measurable right
   *  after the insertion; jsdom/spec report 0/undefined → no clamp). */
  private clampIntoViewport(): void {
    const menu = this.menuEl;
    if (menu === null) return;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      (width === 0 && height === 0)
    ) {
      return; // no layout → no clamp
    }
    const maxX = Math.max(0, window.innerWidth - width);
    const maxY = Math.max(0, window.innerHeight - height);
    const left = Math.min(Math.max(this.x, 0), maxX);
    const top = Math.min(Math.max(this.y, 0), maxY);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  disconnectedCallback(): void {
    document.removeEventListener('pointerdown', this.onDocPointerDown);
    document.removeEventListener('keydown', this.onDocKeydown);
  }

  render(): unknown {
    return <Host></Host>;
  }
}