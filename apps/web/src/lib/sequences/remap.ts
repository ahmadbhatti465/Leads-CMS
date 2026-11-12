/**
 * When a sequence is edited, enrollments keep their position by *step*, not by index.
 * `oldIds` are the step ids in their old order, `newIds` the ids after the edit (new steps included).
 * Returns the index in `newIds` an enrollment at `currentStep` should continue from:
 *  - the same step if it still exists (even if it moved or steps were inserted before it);
 *  - if it was deleted, the next old step that still exists — no step is repeated or skipped;
 *  - `newIds.length` (= finished) if nothing after it survived.
 * Steps added *before* the current one are not sent to leads already past that point.
 */
export function remapStepIndex(oldIds: string[], currentStep: number, newIds: string[]): number {
  if (currentStep >= oldIds.length) return newIds.length;
  for (let i = Math.max(0, currentStep); i < oldIds.length; i++) {
    const at = newIds.indexOf(oldIds[i]);
    if (at >= 0) return at;
  }
  // Every remaining old step was deleted: continue after the last surviving earlier step.
  for (let i = Math.min(currentStep, oldIds.length) - 1; i >= 0; i--) {
    const at = newIds.indexOf(oldIds[i]);
    if (at >= 0) return at + 1;
  }
  return newIds.length;
}
