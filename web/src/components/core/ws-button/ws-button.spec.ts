import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { WsButton } from './ws-button';

async function makePage(
  props: Partial<Pick<WsButton, 'variant' | 'disabled' | 'buttonTitle' | 'type'>> =
    {},
  label = 'OK'
): Promise<SpecPage> {
  return newSpecPage({
    components: [WsButton],
    html: `<ws-button>${label}</ws-button>`,
    // Props are applied by Stencil from attributes only; set them imperatively
    // through the instance in the tests that need them.
  }).then(async (page) => {
    const el = page.root as HTMLElement & WsButton;
    if (props.variant !== undefined) el.variant = props.variant;
    if (props.disabled !== undefined) el.disabled = props.disabled;
    if (props.buttonTitle !== undefined) el.buttonTitle = props.buttonTitle;
    if (props.type !== undefined) el.type = props.type;
    await page.waitForChanges();
    return page;
  });
}

function innerButton(page: SpecPage): HTMLButtonElement {
  const btn = page.root!.shadowRoot!.querySelector('button');
  expect(btn).not.toBeNull();
  return btn!;
}

describe('ws-button', () => {
  it('defaults to the secondary variant with the base classes', async () => {
    const page = await makePage();
    const btn = innerButton(page);
    expect(btn.classList.contains('btn')).toBe(true);
    expect(btn.classList.contains('btn-secondary')).toBe(true);
    expect(btn.classList.contains('btn-primary')).toBe(false);
  });

  it('applies the primary variant class', async () => {
    const page = await makePage({ variant: 'primary' });
    const btn = innerButton(page);
    expect(btn.classList.contains('btn-primary')).toBe(true);
    expect(btn.classList.contains('btn-secondary')).toBe(false);
  });

  it('projects the slot content as the label', async () => {
    const page = await makePage({}, 'Import…');
    expect(page.root!.textContent).toBe('Import…');
    const slot = innerButton(page).querySelector('slot');
    expect(slot).not.toBeNull();
  });

  it('forwards buttonTitle to the inner button', async () => {
    const page = await makePage({ buttonTitle: 'Hint' });
    expect(innerButton(page).getAttribute('title')).toBe('Hint');
  });

  it('defaults to type="button" and honors type="submit"', async () => {
    const a = await makePage();
    expect(innerButton(a).getAttribute('type')).toBe('button');
    const b = await makePage({ type: 'submit' });
    expect(innerButton(b).getAttribute('type')).toBe('submit');
  });

  it('reflects disabled onto the inner button and toggles it', async () => {
    const page = await makePage();
    expect(innerButton(page).hasAttribute('disabled')).toBe(false);
    (page.root as HTMLElement & WsButton).disabled = true;
    await page.waitForChanges();
    expect(innerButton(page).hasAttribute('disabled')).toBe(true);
    (page.root as HTMLElement & WsButton).disabled = false;
    await page.waitForChanges();
    expect(innerButton(page).hasAttribute('disabled')).toBe(false);
  });

  // The guard runs as a document-level capture listener: in a real browser it
  // fires before any host-targeted listener and stops the event. The spec
  // mock DOM has no capture phase (document listeners fire last), so the
  // tests below assert the guard's *decision* via the event flags it sets
  // (`preventDefault` + `stopImmediatePropagation`), which is what the real
  // listener applies.
  it('marks programmatic host clicks suppressed while disabled', async () => {
    const page = await newSpecPage({
      components: [WsButton],
      html: `<ws-button disabled>Go</ws-button>`,
    });
    const el = page.root as HTMLElement;
    const ev = new Event('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    el.dispatchEvent(ev);
    // The guard applies `preventDefault` (+ `stopImmediatePropagation`,
    // which the spec DOM does not model); `defaultPrevented` is the
    // observable part of its decision.
    expect(ev.defaultPrevented).toBe(true);
  });

  it('leaves clicks alone when enabled or when the host is not involved', async () => {
    const page = await newSpecPage({
      components: [WsButton],
      html: `<ws-button disabled>Go</ws-button>`,
    });
    const el = page.root as HTMLElement & WsButton;

    // Enabled host: guard stands down.
    el.disabled = false;
    await page.waitForChanges();
    const evEnabled = new Event('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    el.dispatchEvent(evEnabled);
    expect(evEnabled.defaultPrevented).toBe(false);

    // Disabled host, click on an unrelated element: guard stands down.
    el.disabled = true;
    await page.waitForChanges();
    const other = page.doc.createElement('button');
    page.doc.body.appendChild(other);
    const evOther = new Event('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    other.dispatchEvent(evOther);
    expect(evOther.defaultPrevented).toBe(false);
  });

  it('focusButton() forwards focus to the inner button', async () => {
    const page = await makePage();
    const el = page.root as HTMLElement & WsButton;
    const btn = innerButton(page);
    let focused = false;
    btn.addEventListener('focus', () => {
      focused = true;
    });
    // Stencil exposes @Method through an async wrapper (instance promise),
    // so the forwarded focus lands after a flush.
    el.focusButton();
    await page.waitForChanges();
    expect(focused).toBe(true);
  });
});