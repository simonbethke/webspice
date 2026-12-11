import { Component, Element, h, Method, Prop } from '@stencil/core';

/**
 * Task 42 (docs „Button component (Task 42)"): reusable button. The label
 * is light-DOM content projected through a `<slot>` inside the inner
 * `<button>`; clicks bubble to the host (retargeted), so the handlers can
 * stay with the consumer. Base/variant styles live in `ws-button.css`
 * (deduplicated from the viewer CSS).
 */
@Component({
  tag: 'ws-button',
  styleUrl: 'ws-button.css',
  shadow: true,
})
export class WsButton {
  @Element() el!: HTMLElement;

  /** Visual variant — class `btn-primary` / `btn-secondary` on the inner button. */
  @Prop() variant: 'primary' | 'secondary' = 'secondary';

  /**
   * Disabled state: the inner button gets the native `disabled` attribute;
   * programmatic clicks on the host are suppressed (see
   * `onDocClickCapture`).
   */
  @Prop() disabled = false;

  /**
   * Tooltip of the inner button. Named `buttonTitle` (attribute
   * `button-title`) on purpose: `title` is a reserved public name
   * (native `HTMLElement.prototype.title`) — docs „Button component
   * (Task 42)".
   */
  @Prop({ attribute: 'button-title' }) buttonTitle?: string;

  /** Button type — the inner button never becomes an implicit `submit`. */
  @Prop() type: 'button' | 'submit' = 'button';

  /**
   * A11y: forward the focus to the inner button (the host is not natively
   * focusable). `<app-root>` focuses the splash CTA and the wizard
   * CTAs through it. `async` per the Stencil requirement for external
   * `@Method`s. Named `focusButton` (not `focus`) on purpose: `focus`
   * is a reserved public name (native `HTMLElement.prototype.focus`)
   * — docs „Button component (Task 42)".
   */
  @Method()
  async focusButton(): Promise<void> {
    const root = this.el.shadowRoot;
    if (root === null) return;
    const btn = root.querySelector('button');
    if (btn !== null) btn.focus();
  }

  /**
   * Native semantics for **programmatic** clicks: `HTMLButtonElement.click()`
   * on a disabled button does nothing, but the host is not a form control —
   * a document-level capture listener (fires before any host-targeted
   * listener, independent of registration order) stops the event while
   * disabled. Real clicks on the disabled inner button never dispatch at
   * all, so they need no guard.
   */
  private onDocClickCapture = (ev: Event): void => {
    if (this.disabled !== true) return;
    const path =
      typeof ev.composedPath === 'function' ? ev.composedPath() : ([] as EventTarget[]);
    const involvesHost = path.includes(this.el) || ev.target === this.el;
    if (!involvesHost) return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
  };

  connectedCallback(): void {
    document.addEventListener('click', this.onDocClickCapture, true);
  }

  disconnectedCallback(): void {
    document.removeEventListener('click', this.onDocClickCapture, true);
  }

  render() {
    const variantClass =
      this.variant === 'primary' ? 'btn btn-primary' : 'btn btn-secondary';
    return (
      <button
        type={this.type}
        class={variantClass}
        disabled={this.disabled}
        title={this.buttonTitle}
      >
        <slot></slot>
      </button>
    );
  }
}