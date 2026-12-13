import { Component, Element, Host, Prop, h } from '@stencil/core';

/**
 * One result tab of the tab bar (Task 56, docs „Tab bar component
 * (Task 56)"): the app root passes the open result tabs in opening
 * order with the label already resolved (the component has no i18n —
 * same contract as `<ws-taskbar>`'s rows).
 */
export interface TabBarItem {
  /** Job id (`job-<n>`), carried by the `tab-activate`/`tab-close`
   *  events. */
  id: string;
  /** Label, e. g. „Ergebnis 1" (i18n `tabResult`, n = job ordinal). */
  label: string;
}

/**
 * Task 56 (docs „Tab bar component (Task 56)"): presentation-only tab
 * bar under the menu bar — one editable main tab + N read-only result
 * tabs (✕ closes). **Declarative** like `<ws-taskbar>`/`<ws-toolbar>`
 * (the tab bar carries no imperative SVG, so a Stencil re-render is
 * safe): state comes in as props, actions leave as events. The app root
 * keeps the tab state (source of truth = job/tab state, Task 52) and
 * syncs the props imperatively (`syncTabBar` — the app root itself does
 * not re-render).
 */
@Component({
  tag: 'ws-tab-bar',
  styleUrl: 'ws-tab-bar.css',
  shadow: true,
})
export class WsTabBar {
  @Element() el!: HTMLElement;

  /** Label of the editable main tab (file name, fallback i18n
   *  `tabPlan` — resolved by the app root). */
  @Prop() mainLabel = '';
  /** The result tabs, in opening order (read-only snapshots). */
  @Prop() tabs: TabBarItem[] = [];
  /** Id of the active tab: `'main'` or a result-tab job id. */
  @Prop() activeTab = 'main';
  /** `aria-label` of the ✕ buttons (i18n `closeAria`, resolved by the
   *  app root). */
  @Prop() closeLabel = '';

  /** Fire a tab event with `{ id }` — the app root activates/closes the
   *  tab (the component owns no state). */
  private emit(
    name: 'tab-activate' | 'tab-close',
    id: string
  ): void {
    this.el.dispatchEvent(
      new CustomEvent(name, {
        bubbles: true,
        composed: true,
        detail: { id },
      })
    );
  }

  render(): unknown {
    return (
      <Host>
        <div class="tab-bar">
          {/* Main tab (the editable plan) — no ✕ button. */}
          <div
            class={
              this.activeTab === 'main' ? 'tab tab--active' : 'tab'
            }
            data-tab="main"
          >
            <button
              type="button"
              class="tab-label"
              data-tab-activate="main"
              onClick={() => this.emit('tab-activate', 'main')}
            >
              {this.mainLabel}
            </button>
          </div>
          {/* Result tabs (read-only snapshots, opening order). */}
          {this.tabs.map((tab) => (
            <div
              class={
                this.activeTab === tab.id
                  ? 'tab tab--active'
                  : 'tab'
              }
              data-tab={tab.id}
            >
              <button
                type="button"
                class="tab-label"
                data-tab-activate={tab.id}
                onClick={() => this.emit('tab-activate', tab.id)}
              >
                {tab.label}
              </button>
              <button
                type="button"
                class="tab-close"
                data-tab-close={tab.id}
                aria-label={this.closeLabel}
                onClick={() => this.emit('tab-close', tab.id)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </Host>
    );
  }
}