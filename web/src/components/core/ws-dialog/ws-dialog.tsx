import { Component, Element, Host, Prop, Watch, h } from '@stencil/core';

/**
 * Task 43 (docs „Dialog component (Task 43)"): reusable dialog — the
 * presentation and interaction of the viewer dialogs (card, header, ✕,
 * drag, footer). The consumer (the viewer) keeps the state: which dialog
 * is open, the Escape chain, and the close handlers. The host element is
 * the overlay (absolute, centered, backdrop); the card lives in the
 * shadow root.
 */
@Component({
  tag: 'ws-dialog',
  styleUrl: 'ws-dialog.css',
  shadow: true,
})
export class WsDialog {
  @Element() el!: HTMLElement;

  /** Dialog visible — reflected as the host attribute `open`; the host is
   *  `display:none` while closed (replaces the old `overlay.hidden`). */
  @Prop({ reflect: true }) open = false;

  /** Header title, already resolved by the consumer (set imperatively on
   *  language change; the host carries no `data-i18n`). Named `dialogTitle`
   *  (attribute `dialog-title`, not `title`) on purpose: a native
   *  `HTMLElement.prototype.title` collision would break imperative prop
   *  updates. */
  @Prop({ attribute: 'dialog-title' }) dialogTitle?: string;

  /** Header drag enabled. Named `headerDraggable` (attribute
   *  `header-draggable`, not `draggable`) on purpose: a native
   *  `HTMLElement.prototype.draggable` collision. */
  @Prop({ attribute: 'header-draggable' }) headerDraggable = true;

  /** Render the ✕ close button; clicking it fires `dialog-close`. */
  @Prop() closable = false;

  /**
   * Consumer permission gate for the Escape key: while `open &&
   * escapeClose` an Escape keydown fires `dialog-close`. The viewer
   * syncs this flag to the topmost dialog of the Escape chain; dialogs
   * outside the chain (splash, wizard) never set it.
   */
  @Prop() escapeClose = false;

  /** Render the footer container and show the `footer` slot. */
  @Prop() footer = false;

  /** aria-label of the ✕ button, resolved by the consumer
   *  (i18n `closeAria`: „Schließen"/„Close"). */
  @Prop() closeLabel?: string;

  /** Sets `aria-labelledby` on the card directly instead of the internal
   *  header id (splash: the label is the hero heading in the default
   *  slot). */
  @Prop() labelledby?: string;

  /** The dialog card (shadow root) — drag target. */
  private cardEl: HTMLElement | null = null;

  /** Task 28: current drag offset of the card (one per instance). */
  private offset: { x: number; y: number } | null = null;

  /** Task 28: ongoing drag (`pointerdown` → window `pointerup`/cancel). */
  private drag: {
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null = null;

  /**
   * Task 28: on close (every path — ✕, footer, Escape chain) the drag
   * offset resets, so the next opening is centered.
   */
  @Watch('open')
  onOpenWatch(open: boolean): void {
    if (!open) this.resetDrag();
  }

  /**
   * Escape (Task 43): fires `dialog-close` only while `open &&
   * escapeClose` — the chain priority stays with the viewer, this
   * component only reports „escape happened on me".
   */
  private onDocKeydown = (ev: Event): void => {
    if ((ev as Event & { key?: string }).key !== 'Escape') return;
    if (!this.open || !this.escapeClose) return;
    this.emitClose();
  };

  /** Fire `dialog-close` (✕ click, consumed Escape). */
  private emitClose(): void {
    this.el.dispatchEvent(
      new CustomEvent('dialog-close', { bubbles: true, composed: true })
    );
  }

  /**
   * Task 28 (docs „Dialog component (Task 43)" → Drag): `pointerdown` in
   * the header starts the drag — primary button, **not** on the ✕ button.
   * Window-level `pointermove`/`pointerup`/`pointercancel` carry/end the
   * drag (no `setPointerCapture` — testable in jsdom too).
   */
  private onHeaderPointerDown = (ev: Event): void => {
    if (!this.headerDraggable) return;
    const target = ev.target as Element | null;
    if (target === null || target.closest('button') !== null) return;
    const pe = ev as PointerEvent;
    if (pe.button !== 0) return;
    const card = this.cardEl;
    if (card === null) return;
    const base = this.offset ?? { x: 0, y: 0 };
    this.drag = {
      startX: pe.clientX ?? 0,
      startY: pe.clientY ?? 0,
      baseX: base.x,
      baseY: base.y,
    };
    card.classList.add('is-dragging');
    window.addEventListener('pointermove', this.onDragMove);
    window.addEventListener('pointerup', this.onDragEnd);
    window.addEventListener('pointercancel', this.onDragEnd);
  };

  /**
   * Task 28: drag movement — new offset = base offset + pointer delta,
   * clamped to the overlay bounds (max offset = half of the
   * host−card difference per axis); `transform: translate3d(…)`.
   */
  private onDragMove = (ev: Event): void => {
    const drag = this.drag;
    const card = this.cardEl;
    if (drag === null || card === null) return;
    const pe = ev as PointerEvent;
    const dx = (pe.clientX ?? 0) - drag.startX;
    const dy = (pe.clientY ?? 0) - drag.startY;
    const maxX = Math.max(0, (this.el.clientWidth - card.clientWidth) / 2);
    const maxY = Math.max(0, (this.el.clientHeight - card.clientHeight) / 2);
    const x = Math.min(maxX, Math.max(-maxX, drag.baseX + dx));
    const y = Math.min(maxY, Math.max(-maxY, drag.baseY + dy));
    this.offset = { x, y };
    card.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  /** Task 28: end drag (`pointerup`/`pointercancel`); offset stays. */
  private onDragEnd = (): void => {
    const card = this.cardEl;
    if (this.drag !== null && card !== null) {
      card.classList.remove('is-dragging');
    }
    this.drag = null;
    window.removeEventListener('pointermove', this.onDragMove);
    window.removeEventListener('pointerup', this.onDragEnd);
    window.removeEventListener('pointercancel', this.onDragEnd);
  };

  /** Task 28: reset the drag offset + transform (on close). */
  private resetDrag(): void {
    if (this.drag !== null) this.onDragEnd();
    this.offset = null;
    const card = this.cardEl;
    if (card !== null) {
      card.style.removeProperty('transform');
      card.classList.remove('is-dragging');
    }
  }

  connectedCallback(): void {
    document.addEventListener('keydown', this.onDocKeydown);
  }

  disconnectedCallback(): void {
    document.removeEventListener('keydown', this.onDocKeydown);
    if (this.drag !== null) this.onDragEnd();
  }

  render(): unknown {
    const headerId = 'ws-dialog-title';
    const ariaLabelledby =
      this.labelledby ?? (this.dialogTitle !== undefined ? headerId : undefined);
    return (
      <Host>
        <div
          class="card"
          role="dialog"
          aria-modal="true"
          aria-labelledby={ariaLabelledby}
          ref={(cardEl) => {
            this.cardEl = cardEl as HTMLElement | null;
          }}
        >
          {this.dialogTitle !== undefined ? (
            <div class="dialog-header" onPointerDown={this.onHeaderPointerDown}>
              <h2 class="dialog-title" id={headerId}>
                {this.dialogTitle}
              </h2>
              {this.closable ? (
                <button
                  type="button"
                  class="dialog-close-x"
                  aria-label={this.closeLabel}
                  onClick={() => this.emitClose()}
                >
                  ✕
                </button>
              ) : null}
            </div>
          ) : null}
          <slot></slot>
          {this.footer ? (
            <div class="dialog-footer">
              <slot name="footer"></slot>
            </div>
          ) : null}
        </div>
      </Host>
    );
  }
}