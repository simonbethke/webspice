import { Component, Element, Host, Prop, h } from '@stencil/core';

/**
 * Task 44 (docs „Toolbar component (Task 44)"): one menu entry.
 * `separator: true` renders a separator row (no button — `action`/`label`
 * stay unused); `disabled` maps to the item button's `disabled` attribute.
 */
export interface ToolbarMenuItem {
  /** Identifier carried by the `menu-action` event (`detail.action`). */
  action?: string;
  /** Label text, already resolved by the consumer (the component has no
   *  i18n; on language change the consumer rebuilds the `menus` prop). */
  label?: string;
  /** Render a `.menu-separator` row instead of a button. */
  separator?: boolean;
  /** Disabled item button (clicks fire nothing). */
  disabled?: boolean;
}

/**
 * Task 44: one menu of the bar — title + panel. `name` identifies the
 * panel (`data-menu-panel`), `label` is the title text.
 */
export interface ToolbarMenu {
  name: string;
  label: string;
  items: ToolbarMenuItem[];
}

/**
 * Task 44 (docs „Toolbar component (Task 44)"): reusable menu bar — the
 * presentation and the open/close interaction (toggle, outside click,
 * Escape) of the viewer menus. The consumer keeps the state: the menu
 * model (labels + actions) and the action handlers. Item clicks fire
 * `menu-action` with `detail.action`; the consumer runs the known handler.
 */
@Component({
  tag: 'ws-toolbar',
  styleUrl: 'ws-toolbar.css',
  shadow: true,
})
export class WsToolbar {
  @Element() el!: HTMLElement;

  /** The menu model (titles + items). Rebuilt imperatively by the consumer
   *  (language change, item `disabled` sync); the open state survives the
   *  re-render (`openName` below). */
  @Prop() menus: ToolbarMenu[] = [];

  /**
   * Consumer permission gate for the Escape key (analogous to
   * `ws-dialog.escapeClose`): the consumer syncs this to `false` while a
   * dialog of the Escape chain is open, so the menus never react to the
   * same Escape as a dialog. Default `true` (no dialog open).
   */
  @Prop() escapeClose = true;

  /**
   * The open menu (`null` = all closed). A plain field, not a `@State`:
   * the panel visibility is toggled imperatively (no re-render, like the
   * former viewer implementation); the field stays the source of truth so
   * prop-change re-renders re-apply the same visibility.
   */
  private openName: string | null = null;

  /** Toggle menu `name`: already open → close; otherwise open (the other
   *  menus close — exactly one panel open, as before). */
  private toggleMenu(name: string): void {
    if (this.openName === name) {
      this.closeMenus();
      return;
    }
    this.openName = name;
    this.syncPanels();
  }

  /** Close all open menus (outside click, Escape, after an item click). */
  private closeMenus(): void {
    this.openName = null;
    this.syncPanels();
  }

  /** Apply `openName` to the panels (`hidden` attribute, imperative). */
  private syncPanels(): void {
    const root = this.el.shadowRoot;
    if (root === null) return;
    for (const panel of Array.from(
      root.querySelectorAll<HTMLElement>('[data-menu-panel]')
    )) {
      panel.hidden = panel.getAttribute('data-menu-panel') !== this.openName;
    }
  }

  /**
   * Item click: only enabled items act — close the menu first, then fire
   * `menu-action` with the item's action identifier.
   */
  private onItemClicked(item: ToolbarMenuItem): void {
    if (item.disabled === true) return;
    const action = item.action;
    this.closeMenus();
    if (action !== undefined) {
      this.el.dispatchEvent(
        new CustomEvent('menu-action', {
          bubbles: true,
          composed: true,
          detail: { action },
        })
      );
    }
  }

  /**
   * Click outside the toolbar → close the open menu. On the `document`
   * listener `ev.target` is *retargeted* by the shadow DOM: the real
   * click point is at `composedPath()[0]` — it lies inside the toolbar
   * (host, shadow root or one of its trees) for any click on the menus.
   */
  private onDocClick = (ev: Event): void => {
    const first = ev.composedPath()[0];
    if (first instanceof Node) {
      const root = this.el.shadowRoot;
      const inside =
        first === this.el ||
        this.el.contains(first) ||
        (root !== null && root.contains(first));
      if (inside) return;
    }
    this.closeMenus();
  };

  /**
   * Escape (Task 44): closes the open menus, but only while `escapeClose`
   * — the chain priority (dialog before menu) stays with the consumer,
   * which syncs the gate (`syncEscapeTargets()`).
   */
  private onDocKeydown = (ev: Event): void => {
    if ((ev as Event & { key?: string }).key !== 'Escape') return;
    if (!this.escapeClose) return;
    this.closeMenus();
  };

  connectedCallback(): void {
    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onDocKeydown);
  }

  disconnectedCallback(): void {
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onDocKeydown);
  }

  render(): unknown {
    return (
      <Host>
        <div class="menubar">
          {this.menus.map((menu) => (
            <div class="menu" key={menu.name}>
              <button
                type="button"
                class="menu-title"
                data-menu-name={menu.name}
                onClick={() => {
                  this.toggleMenu(menu.name);
                }}
              >
                {menu.label}
              </button>
              <ul
                class="menu-panel"
                data-menu-panel={menu.name}
                hidden={this.openName !== menu.name}
              >
                {menu.items.map((item) =>
                  item.separator === true ? (
                    <li class="menu-separator" aria-hidden="true"></li>
                  ) : (
                    <li>
                      <button
                        type="button"
                        class="menu-item"
                        disabled={item.disabled === true}
                        onClick={() => {
                          this.onItemClicked(item);
                        }}
                      >
                        {item.label}
                      </button>
                    </li>
                  )
                )}
              </ul>
            </div>
          ))}
        </div>
      </Host>
    );
  }
}