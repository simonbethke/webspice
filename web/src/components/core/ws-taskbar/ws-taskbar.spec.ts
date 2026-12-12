import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { TaskbarJob, WsTaskbar } from './ws-taskbar';

/**
 * Task 52 (docs „Required test cases" → „From Task 52", „From Task 54"):
 * unit tests for the presentation-only task bar — bar texts (active +
 * duration slot), the progress modes (indeterminate / determinate +
 * percent / hidden), the drop-up list (icon toggle, one row per job:
 * label + analysis text, status, duration) and the `taskbar-action`
 * payload of the row result buttons (Task 54: the bar itself carries
 * **no** result button).
 */

/** Synthetic job rows (newest first, texts already resolved). */
const JOBS: TaskbarJob[] = [
  {
    id: 'job-2',
    label: 'Auftrag 2',
    analysisText: '.tran 0 10m',
    statusText: 'Fertig',
    durationText: 'Dauer: 1,2 s',
    hasResult: true,
  },
  {
    id: 'job-1',
    label: 'Auftrag 1',
    analysisText: '.op',
    statusText: 'Fehler',
    hasResult: true,
  },
];

async function makePage(
  props: Partial<{
    jobs: TaskbarJob[];
    activeText: string;
    timerText: string;
    progress: number | null | undefined;
    pctText: string;
    listAria: string;
    resultText: string;
  }> = {}
): Promise<SpecPage> {
  const page = await newSpecPage({
    components: [WsTaskbar],
    html: `<ws-taskbar></ws-taskbar>`,
  });
  const el = page.root as HTMLElement & WsTaskbar;
  el.jobs = props.jobs ?? JOBS;
  el.activeText = props.activeText ?? 'Fertig';
  el.timerText = props.timerText ?? 'Dauer: 1,2 s';
  if (props.progress !== undefined) el.progress = props.progress;
  el.pctText = props.pctText ?? '';
  el.listAria = props.listAria ?? 'Auftragsliste';
  el.resultText = props.resultText ?? 'Ergebnis';
  await page.waitForChanges();
  return page;
}

function shadow(page: SpecPage): ShadowRoot {
  const root = page.root!.shadowRoot;
  if (root === null) throw new Error('shadow root not found');
  return root;
}

/** Collects `taskbar-action` events fired on the host. */
function listen(page: SpecPage): CustomEvent[] {
  const events: CustomEvent[] = [];
  page.root!.addEventListener('taskbar-action', (ev) => {
    events.push(ev as CustomEvent);
  });
  return events;
}

describe('ws-taskbar', () => {
  it('empty `jobs` → the bar is hidden (nothing rendered)', async () => {
    const page = await makePage({ jobs: [] });
    expect(shadow(page).querySelector('.taskbar')).toBeNull();
  });

  it('bar renders `activeText` + `timerText` (duration slot); no result button in the bar (Task 54)', async () => {
    const page = await makePage();
    expect(shadow(page).querySelector('.taskbar-active')?.textContent).toBe(
      'Fertig'
    );
    expect(shadow(page).querySelector('.taskbar-timer')?.textContent).toBe(
      'Dauer: 1,2 s'
    );
    // Task 54: the result buttons live only in the drop-up rows.
    expect(shadow(page).querySelector('.taskbar-bar-result')).toBeNull();
    // An empty timer slot renders nothing.
    const page2 = await makePage({ timerText: '' });
    expect(shadow(page2).querySelector('.taskbar-timer')).toBeNull();
    // A running bar job: no timer text, indeterminate bar, no percent.
    const page3 = await makePage({
      jobs: [{ id: 'job-1', label: 'Auftrag 1', statusText: 'Rechnet …', hasResult: false }],
      activeText: 'Rechnet …',
      timerText: '',
      progress: null,
    });
    expect(shadow(page3).querySelector('.taskbar-timer')).toBeNull();
    expect(shadow(page3).querySelector('.taskbar-bar-result')).toBeNull();
  });

  it('determinate progress renders `pctText`; indeterminate/hidden render no percent (Task 54)', async () => {
    const page = await makePage({
      progress: 0.37,
      activeText: 'Rechnet …',
      pctText: '37 %',
    });
    expect(shadow(page).querySelector('.taskbar-pct')?.textContent).toBe('37 %');
    // Indeterminate: no percent text.
    const page2 = await makePage({ progress: null, activeText: 'Rechnet …' });
    expect(shadow(page2).querySelector('.taskbar-pct')).toBeNull();
    // Finished: no percent text.
    const page3 = await makePage({ progress: undefined });
    expect(shadow(page3).querySelector('.taskbar-pct')).toBeNull();
  });

  it('progress: `null` → indeterminate fill (no inline width); ratio → determinate inline width', async () => {
    const page = await makePage({ progress: null, activeText: 'Rechnet …' });
    const fill = shadow(page).querySelector<HTMLElement>('.taskbar-progress-fill');
    expect(fill).not.toBeNull();
    expect(fill!.classList.contains('taskbar-progress-fill--determinate')).toBe(
      false
    );
    expect(fill!.style.width).toBe('');
    // Determinate: inline width = ratio (rounded percent).
    const page2 = await makePage({ progress: 0.5, activeText: 'Rechnet …' });
    const fill2 = shadow(page2).querySelector<HTMLElement>(
      '.taskbar-progress-fill'
    )!;
    expect(fill2.classList.contains('taskbar-progress-fill--determinate')).toBe(
      true
    );
    expect(fill2.style.width).toBe('50%');
  });

  it('progress `undefined` → the track is hidden (no job running)', async () => {
    const page = await makePage({ progress: undefined, activeText: 'Fertig' });
    expect(shadow(page).querySelector('.taskbar-progress')).toBeNull();
  });

  it('list hidden by default; the icon toggles it (drop-up); `aria-expanded` follows', async () => {
    const page = await makePage();
    expect(shadow(page).querySelector('.taskbar-list')).toBeNull();
    const icon = shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!;
    expect(icon.getAttribute('aria-label')).toBe('Auftragsliste');
    expect(icon.getAttribute('aria-expanded')).toBe('false');
    icon.click();
    await page.waitForChanges();
    expect(shadow(page).querySelector('.taskbar-list')).not.toBeNull();
    // The list insertion re-renders the bar (the vdom replaces the icon
    // element) — re-query and follow `aria-expanded` on the live node.
    const iconOpen = shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!;
    expect(iconOpen.getAttribute('aria-expanded')).toBe('true');
    iconOpen.click();
    await page.waitForChanges();
    expect(shadow(page).querySelector('.taskbar-list')).toBeNull();
    const iconClosed = shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!;
    expect(iconClosed.getAttribute('aria-expanded')).toBe('false');
  });

  it('one row per job (newest first as given: label + analysis text, status, duration on finished only)', async () => {
    const page = await makePage();
    shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!.click();
    await page.waitForChanges();
    const rows = Array.from(shadow(page).querySelectorAll('.taskbar-row'));
    expect(rows).toHaveLength(2);
    // Row order = prop order (the app root passes newest first).
    expect(rows[0].querySelector('.taskbar-label')?.textContent).toBe(
      'Auftrag 2'
    );
    // Task 54: the analyzed directive follows the label.
    expect(rows[0].querySelector('.taskbar-analysis')?.textContent).toBe(
      '.tran 0 10m'
    );
    expect(rows[0].querySelector('.taskbar-status')?.textContent).toBe(
      'Fertig'
    );
    expect(rows[0].querySelector('.taskbar-duration')?.textContent).toBe(
      'Dauer: 1,2 s'
    );
    expect(rows[1].querySelector('.taskbar-label')?.textContent).toBe(
      'Auftrag 1'
    );
    expect(rows[1].querySelector('.taskbar-analysis')?.textContent).toBe(
      '.op'
    );
    expect(rows[1].querySelector('.taskbar-status')?.textContent).toBe(
      'Fehler'
    );
    // Error row: no duration span (errors show only the status).
    expect(rows[1].querySelector('.taskbar-duration')).toBeNull();
    // No analysis text → no analysis span (empty string / undefined).
    const page2 = await makePage({
      jobs: [{ id: 'job-1', label: 'Auftrag 1', analysisText: '', statusText: 'Fehler', hasResult: true }],
    });
    shadow(page2).querySelector<HTMLButtonElement>('.taskbar-icon')!.click();
    await page2.waitForChanges();
    expect(
      shadow(page2).querySelector('.taskbar-row .taskbar-analysis')
    ).toBeNull();
  });

  it('row result button (done + error) fires `taskbar-action` with {jobId, action: "result"}; queued rows have none', async () => {
    const page = await makePage({
      jobs: [
        { id: 'job-2', label: 'Auftrag 2', statusText: 'Fertig', hasResult: true },
        { id: 'job-1', label: 'Auftrag 1', statusText: 'Rechnet …', hasResult: false },
      ],
    });
    const events = listen(page);
    shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!.click();
    await page.waitForChanges();
    const rows = Array.from(shadow(page).querySelectorAll('.taskbar-row'));
    // The queued row (job-1) carries no result button.
    expect(rows[1].querySelector('.taskbar-row-result')).toBeNull();
    // The done row (job-2) fires the event.
    rows[0].querySelector<HTMLButtonElement>('.taskbar-row-result')!.click();
    await page.waitForChanges();
    expect(events).toHaveLength(1);
    const detail = events[0].detail as { jobId: string; action: string };
    expect(detail).toEqual({ jobId: 'job-2', action: 'result' });
    // The event bubbles and is composed (reaches the app root).
    expect(events[0].bubbles).toBe(true);
    expect(events[0].composed).toBe(true);
  });

  it('rebuilding the props re-renders the texts (language switch)', async () => {
    const page = await makePage();
    const el = page.root as HTMLElement & WsTaskbar;
    el.jobs = [
      {
        id: 'job-1',
        label: 'Job 1',
        statusText: 'Done',
        durationText: 'Duration: 1.2 s',
        hasResult: true,
      },
    ];
    el.activeText = 'Done';
    el.resultText = 'Result';
    await page.waitForChanges();
    expect(shadow(page).querySelector('.taskbar-active')?.textContent).toBe(
      'Done'
    );
    shadow(page).querySelector<HTMLButtonElement>('.taskbar-icon')!.click();
    await page.waitForChanges();
    expect(shadow(page).querySelector('.taskbar-label')?.textContent).toBe(
      'Job 1'
    );
    expect(shadow(page).querySelector('.taskbar-row-result')?.textContent).toBe(
      'Result'
    );
  });
});