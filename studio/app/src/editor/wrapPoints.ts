// Where a wrapped line of code may break. Chained calls (`s("bd").gain(.6).room(.3)`) have no spaces,
// so the browser broke them anywhere (`.ga` / `in(.6)`). A zero-width <wbr> before each `.name(` of a
// chain gives it a better place; wrapped rows hang under the line's own text (editor.css).
import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';

class BreakPoint extends WidgetType {
  eq() { return true; }
  toDOM() { return document.createElement('wbr'); }
  ignoreEvent() { return true; }
}
const point = Decoration.widget({ widget: new BreakPoint(), side: -1 });

/** Offsets (into `text`) of the `.` that starts a chained call after a closing `)` or `]`. */
export function chainBreaks(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/[)\]]\s*(\.)[A-Za-z_$][\w$]*\s*\(/g)) out.push(m.index + m[0].indexOf('.'));
  return out;
}

function build(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    for (const i of chainBreaks(text)) b.add(from + i, from + i, point);
  }
  return b.finish();
}

/** The break points, kept for the visible part of the document. */
export const wrapPoints = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = build(view); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = build(u.view); }
}, { decorations: (v) => v.decorations });
