import { Component, Element, Host, Prop, State, h } from '@stencil/core';

/**
 * One row of the task bar's drop-up list (Task 52, docs „Asynchrone
 * Simulations-Aufträge (Task 52)" → „Task bar"): the app root passes
 * the finished jobs **newest first** with all texts already resolved
 * (the component has no i18n — same contract as `<ws-toolbar>`'s
 * menus).
 */
export interface TaskbarJob {
  /** Job id (`job-<n>`), carried by the `taskbar-action` event. */
  id: string;
  /** Label, e. g. „Auftrag 1" (i18n `taskJob`). */
  label: string;
  /** Analyzed directive, e. g. `.tran 0 10m` / `.op` (Task 54: first
   *  analysis line of the job's netlist — `firstAnalysisLine()` in
   *  `netlist.ts`; resolved by the app root). */
  analysisText?: string;
  /** Status text: `taskQueued`/`taskBusy`/`taskDone`/`taskError`. */
  statusText: string;
  /** „Dauer: 1,2 s" (i18n `taskDuration`) — finished jobs only. */
  durationText?: string;
  /** Result button shown (done + error jobs; not while queued). */
  hasResult: boolean;
}

/**
 * Task 52 (docs „Asynchrone Simulations-Aufträge (Task 52)" → „Task
 * bar"): presentation-only task bar — state comes in as props, actions
 * leave as events (pattern like `<ws-toolbar>`/`<ws-dialog>`). Docked
 * in the **status bar, left half** (Task 53 follow-up; previously a
 * fixed box at the bottom right), visible as soon as at least one job
 * exists; shows the active or last finished job (status text +
 * duration slot — **no timer text while running**, Task 54) and the
 * progress bar (indeterminate until the first `.tran` sample, then
 * determinate `time/tstop` + small percent text). Result buttons live
 * **only in the drop-up rows** (Task 54).
 */
@Component({
  tag: 'ws-taskbar',
  styleUrl: 'ws-taskbar.css',
  shadow: true,
})
export class WsTaskbar {
  @Element() el!: HTMLElement;

  /** All jobs of the queue, **newest first** (one list row each). */
  @Prop() jobs: TaskbarJob[] = [];
  /** Status text of the bar: the active (running) or the last finished
   *  job — resolved by the app root (no i18n in the component). */
  @Prop() activeText = '';
  /** Duration slot of the bar: empty while running (Task 54: no timer
   *  text — the ticking text „sprang"), „Dauer: …" when finished. */
  @Prop() timerText = '';
  /** Progress: `number` = determinate inline width (`time/tstop`
   *  ratio 0…1), `null` = indeterminate (no `.tran` sample yet),
   *  `undefined` = track hidden (no job running). */
  @Prop() progress?: number | null;
  /** Small percent text of the determinate bar (Task 54, e. g.
   *  `37 %` — language-neutral, fixed-width slot); `''` = none
   *  (indeterminate / hidden / finished). */
  @Prop() pctText = '';
  /** `aria-label` of the list icon (i18n `taskListAria`, resolved by
   *  the app root). */
  @Prop() listAria = '';
  /** Label of the result buttons, bar + rows (i18n `taskResult`). */
  @Prop() resultText = '';
  /** Drop-up list open/closed (icon toggle). */
  @State() listOpen = false;

  /** Icon click: toggle the drop-up list. */
  private onToggle = (): void => {
    this.listOpen = !this.listOpen;
  };

  /** Result button of a row (list or bar): fire `taskbar-action` with
   *  `{ jobId, action: 'result' }` — the app root opens the result tab
   *  (done) or the error dialog (error). */
  private onResult = (jobId: string): void => {
    this.el.dispatchEvent(
      new CustomEvent('taskbar-action', {
        bubbles: true,
        composed: true,
        detail: { jobId, action: 'result' },
      })
    );
  };

  render(): unknown {
    if (this.jobs.length === 0) return null;
    return (
      <Host part="taskbar">
        <div class="taskbar">
          {/* Drop-up list (all jobs, newest first) — above the bar. */}
          {this.listOpen && (
            <div class="taskbar-list" part="list">
              <ul>
                {this.jobs.map((job) => (
                  <li class="taskbar-row" part="row">
                    <span class="taskbar-label">{job.label}</span>
                    {job.analysisText !== undefined &&
                      job.analysisText !== '' && (
                        <span class="taskbar-analysis">{job.analysisText}</span>
                      )}
                    <span class="taskbar-status">{job.statusText}</span>
                    {job.durationText !== undefined && (
                      <span class="taskbar-duration">{job.durationText}</span>
                    )}
                    {job.hasResult && (
                      <button
                        type="button"
                        class="taskbar-row-result"
                        data-job-id={job.id}
                        aria-label={`${this.resultText} — ${job.label}`}
                        onClick={() => this.onResult(job.id)}
                      >
                        {this.resultText}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {/* Bar: status text + duration slot + progress + percent text
              + list icon (Task 54: no result button in the bar — the
              result buttons live only in the drop-up rows). */}
          <div class="taskbar-bar">
            <span class="taskbar-active">{this.activeText}</span>
            {this.timerText !== '' && <span class="taskbar-timer">{this.timerText}</span>}
            {/* Progress: determinate (inline width from the ratio),
                indeterminate (CSS animation, no inline width) — or
                hidden while no job runs (`progress === undefined`).
                Stencil's vdom style is object-form (`vdomStyle` build
                flag): `{ width: … }`, never a style string. */}
            {this.progress !== undefined && (
              <div class="taskbar-progress" part="progress">
                <div
                  class={
                    this.progress !== null
                      ? 'taskbar-progress-fill taskbar-progress-fill--determinate'
                      : 'taskbar-progress-fill'
                  }
                  style={
                    this.progress !== null
                      ? { width: `${Math.round(clamp01(this.progress) * 100)}%` }
                      : undefined
                  }
                ></div>
              </div>
            )}
            {/* Percent text of the determinate bar (Task 54): fixed
                width, language-neutral (`37 %`). */}
            {this.pctText !== '' && <span class="taskbar-pct">{this.pctText}</span>}
            <button
              type="button"
              class="taskbar-icon"
              aria-expanded={this.listOpen ? 'true' : 'false'}
              aria-label={this.listAria}
              onClick={this.onToggle}
            >
              ≡
            </button>
          </div>
        </div>
      </Host>
    );
  }
}

/** Clamp a ratio to [0, 1] (determinate fill width). */
function clamp01(ratio: number): number {
  return Math.min(1, Math.max(0, ratio));
}