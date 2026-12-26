// Shawarma's change inside the editor. While a reply is still coming in, the editor shows the code as Shawarma
// writes it (read-only, marked against the code as it was). A finished change is kept by itself: the editor then
// holds the new code, its changed and new lines carry the same Changed / New marks as the player's lanes, and the
// one review bar (player/ChangeStrip.tsx) sits over the code. The old review session (Keep / Undo on each change,
// Cancel review, Undo all, Keep all) is gone.
import { Compartment, ChangeSet, EditorState, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, EditorView, showPanel, WidgetType, type DecorationSet, type Panel } from '@codemirror/view';
import { Chunk, diff, getChunks, unifiedMergeView } from '@codemirror/merge';
import './review.css';
import { t } from '../i18n';

const slot = new Compartment();
const installed = new WeakSet<EditorView>();

// While a reply is still coming in, the editor shows the code as Shawarma writes it: read-only, the changes
// marked against the code as it was. Once the reply is done the change is kept and the marks become Changed / New.
const writing = new WeakMap<EditorView, { original: string }>();
export const isWriting = (view: EditorView) => writing.has(view);

function install(view: EditorView) {
  if (installed.has(view)) return;
  installed.add(view);
  view.dispatch({ effects: StateEffect.appendConfig.of([slot.of([]), landedField]) });
}

function writingPanel(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'cm-review-panel cm-writing-panel';
  dom.setAttribute('role', 'status');
  const title = document.createElement('span');
  title.className = 'cm-review-title cm-writing-title';
  title.textContent = t('studio.review.writing');
  const count = document.createElement('span');
  count.className = 'cm-review-count';
  dom.append(title, count);
  const refresh = () => {
    const n = chunkCount(view);
    count.textContent = n ? t('studio.review.soFar', { count: n }) : '';
  };
  refresh();
  return { dom, top: true, update: refresh };
}

/**
 * Shows `code` (the reply so far) in the editor, marked against `original`. The first call takes the editor
 * over (it must hold `original`); later calls move it on.
 */
export function showWriting(view: EditorView, original: string, code: string): boolean {
  install(view);
  if (!writing.has(view)) {
    if (view.state.doc.toString() !== original) setCodeMinimal(view, original);
    writing.set(view, { original });
    view.dispatch({
      changes: changesTo(view, code),
      effects: slot.reconfigure([
        unifiedMergeView({ original, mergeControls: false, highlightChanges: true, gutter: true, allowInlineDiffs: true }),
        EditorState.readOnly.of(true),
        showPanel.of(writingPanel),
      ]),
    });
  } else {
    if (view.state.doc.toString() === code) return true;
    view.dispatch({ changes: changesTo(view, code) });
  }
  // follow the newest change, as if it were typed
  const chunks = getChunks(view.state)?.chunks ?? [];
  const last = chunks.at(-1);
  if (last) view.dispatch({ effects: EditorView.scrollIntoView(Math.min(last.toB, view.state.doc.length), { y: 'nearest', yMargin: 48 }) });
  return true;
}

/** Ends the writing view and puts the code it started from back. */
export function endWriting(view: EditorView): void {
  const w = writing.get(view);
  if (!w) return;
  writing.delete(view);
  view.dispatch({ changes: changesTo(view, w.original), effects: slot.reconfigure([]) });
}

const chunkCount = (view: EditorView) => getChunks(view.state)?.chunks.length ?? 0;

/** The smallest change set turning the editor's document into `code` (keeps the cursor and scroll in place). */
function changesTo(view: EditorView, code: string): ChangeSet {
  const doc = view.state.doc.toString();
  return ChangeSet.of(diff(doc, code).map((c) => ({ from: c.fromA, to: c.toA, insert: code.slice(c.fromB, c.toB) })), doc.length);
}

/** Replaces the document with `code` through a minimal edit instead of replacing everything. */
export function setCodeMinimal(view: EditorView, code: string): void {
  if (view.state.doc.toString() === code) return;
  view.dispatch({ changes: changesTo(view, code) });
}

/** The same, as an undo step of its own (a tap in the player): the history joins no event of this kind to another. */
export function setCodeStep(view: EditorView, code: string): void {
  if (view.state.doc.toString() === code) return;
  view.dispatch({ changes: changesTo(view, code), userEvent: 'input.tap' });
}

// ---- a kept change: its lines marked in the editor ---------------------------------------------------------------

class MarkWidget extends WidgetType {
  constructor(readonly kind: 'new' | 'changed') { super(); }
  eq(other: MarkWidget) { return other.kind === this.kind; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'player-badge cm-landed-badge';
    el.textContent = this.kind === 'new' ? t('studio.player.new') : t('studio.player.changed');
    return el;
  }
  ignoreEvent() { return true; }
}

const setLanded = StateEffect.define<DecorationSet>();
const landedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setLanded)) return e.value;
    return tr.docChanged ? marks.map(tr.changes) : marks;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The lines of `doc` that differ from `before`: each run of them, and whether it is new (nothing stood there) or changed. */
export function landedLines(before: string, doc: Text): { from: number; to: number; kind: 'new' | 'changed' }[] {
  const out: { from: number; to: number; kind: 'new' | 'changed' }[] = [];
  for (const c of Chunk.build(Text.of(before.split('\n')), doc)) {
    if (c.fromB >= c.toB) continue;   // lines only taken out: nothing of it stands in the code now
    const first = doc.lineAt(Math.min(c.fromB, doc.length)).number;
    const last = doc.lineAt(Math.min(Math.max(c.fromB, c.toB - 1), doc.length)).number;
    out.push({ from: first, to: last, kind: c.fromA >= c.toA ? 'new' : 'changed' });
  }
  return out;
}

/** Marks what a kept change did, against the code as it was before it: Changed / New on its lines (until clearLanded). */
export function showLanded(view: EditorView, before: string): void {
  install(view);
  const doc = view.state.doc;
  const ranges = [];
  for (const run of landedLines(before, doc)) {
    for (let n = run.from; n <= run.to; n++) ranges.push(Decoration.line({ class: 'cm-landed-line' }).range(doc.line(n).from));
    ranges.push(Decoration.widget({ widget: new MarkWidget(run.kind), side: 1 }).range(doc.line(run.from).to));
  }
  view.dispatch({ effects: setLanded.of(Decoration.set(ranges, true)) });
}

/** Takes the marks of a kept change away (it was undone, or the next message went out). */
export function clearLanded(view: EditorView): void {
  if (!installed.has(view) || view.state.field(landedField, false)?.size === 0) return;
  view.dispatch({ effects: setLanded.of(Decoration.none) });
}
