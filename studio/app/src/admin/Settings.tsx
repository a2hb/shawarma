// Admin, Settings (/admin/settings): every feature switch and limit that used to be an environment variable, in four
// tabs (Features, Budgets, Messages, Team). Each row: its name, one line on what it does, its control, and "from env"
// while the value still comes from the server's environment (saving here takes over). "Save changes" sends every
// changed value at once; the server checks them and writes each change to the audit log. Keys and passwords stay in
// the secrets vault and never come here (server/src/appSettings/).
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { PageHead } from './ui';
import {
  changesOf, dayOf, getSettings, groupsOf, saveSettings, TAB_LABELS, type SettingRow, type SettingsReport, type SettingTab, type SettingValue,
} from './settingsApi';
import './settings.css';
import { isEnter } from '../shell/keys';

type OnError = (e: unknown, set: (m: string) => void) => void;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `initial` and `initialTab`: tests draw the page from a report without the server. */
/** The tab an address asks for (/admin/settings?tab=messages: Automations links each switch to its tab). */
const tabFromUrl = (): SettingTab | null => {
  if (typeof window === 'undefined') return null;
  const t = new URLSearchParams(window.location.search).get('tab');
  return t && t in TAB_LABELS ? t as SettingTab : null;
};

export function Settings({ onError, initial, initialTab }: { onError: OnError; initial?: SettingsReport; initialTab?: SettingTab }) {
  const [report, setReport] = useState<SettingsReport | null>(initial ?? null);
  const [draft, setDraft] = useState<Record<string, SettingValue>>({});
  const [tab, setTab] = useState<SettingTab>(() => initialTab ?? tabFromUrl() ?? 'features');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (!initial) getSettings().then(setReport, (e) => onError(e, setError)); }, []);
  if (!report) return error ? <p role="alert" className="err-text">{error}</p> : null;

  const rows = report.settings;
  const changes = changesOf(rows, draft);
  const count = Object.keys(changes).length;
  const valueOf = (r: SettingRow): SettingValue => (r.key in draft ? draft[r.key] : r.type === 'date' ? dayOf(r.value) : r.value);
  const set = (key: string, v: SettingValue) => { setNote(null); setDraft((d) => ({ ...d, [key]: v })); };
  const byKey = (k: string) => rows.find((r) => r.key === k);
  /** Keeps values that still come from the environment here as they are (saved with the next Save). */
  const keep = (list: readonly SettingRow[]) => { setNote(null); setDraft((d) => ({ ...Object.fromEntries(list.map((r) => [r.key, r.value])), ...d })); };
  const fromEnv = rows.filter((r) => r.from === 'env');

  const save = () => {
    // a date field left empty is "no date" (only where the setting allows it; the server says so otherwise)
    const values = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, byKey(k)?.type === 'date' && v === '' ? null : v]));
    setBusy(true);
    setError(null);
    saveSettings(values).then((r) => {
      setReport(r);
      setDraft({});
      setNote(r.changed?.length ? `Saved: ${plural(r.changed.length, 'change', 'changes')}. It applies now.` : 'Nothing changed.');
    }, (e) => onError(e, setError)).finally(() => setBusy(false));
  };

  const groups = groupsOf(rows, tab);
  return (
    <section className="admin-section aset">
      <PageHead title="Settings" sub="Every switch and limit lives here. Changes apply at once and go into the Audit log.">
        <span className="aset-save">
          {(note || count > 0) && <span className="aset-status" role="status">{note ?? `${plural(count, 'unsaved change', 'unsaved changes')}`}</span>}
          <button type="button" className="btn btn-primary" disabled={busy || count === 0 || !report.saving} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        </span>
      </PageHead>
      {error && <p role="alert" className="err-text">{error}</p>}
      {!report.saving && <p className="aset-warn">This server has no database to save to: what you see comes from its environment.</p>}

      <div className="aset-tabs" role="tablist" aria-label="Settings sections">
        {report.tabs.map((t) => {
          const dirty = rows.some((r) => r.tab === t && r.key in changes);
          return (
            <button key={t} type="button" role="tab" id={`aset-tab-${t}`} aria-selected={tab === t} aria-controls="aset-panel"
              className={`aset-tab${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>
              {TAB_LABELS[t]}{dirty && <span className="aset-dot" aria-label="unsaved changes" />}
            </button>
          );
        })}
      </div>

      <div className="aset-cards" role="tabpanel" id="aset-panel" aria-labelledby={`aset-tab-${tab}`}>
        {groups.map((g) => (
          <div key={g.group} className="aset-card">
            <div className="aset-card-head">
              <h3>{g.group}</h3>
              {g.group === 'Automations' && <a className="aset-card-link" href="/admin/automations">details in Automations</a>}
            </div>
            {tab === 'team' && g === groups[0] && <OwnerRow owner={report.owner} />}
            {g.rows.map((r) => {
              const paired = rows.find((x) => x.pairedWith === r.key);
              return (
                <SettingLine key={r.key} row={r} value={valueOf(r)} onChange={(v) => set(r.key, v)} disabled={busy}
                  kept={[r, paired].some((x) => x && x.from === 'env' && x.key in draft)} onKeep={() => keep([r, paired].filter((x): x is SettingRow => Boolean(x && x.from === 'env')))}
                  paired={paired ? { row: paired, value: valueOf(paired), onChange: (v) => set(paired.key, v) } : undefined} />
              );
            })}
          </div>
        ))}
      </div>
      {fromEnv.length > 0 && (
        <p className="aset-foot">
          {plural(fromEnv.length, 'value still comes', 'values still come')} from the server’s settings file.{' '}
          <button type="button" className="aset-keep" disabled={busy || !report.saving || fromEnv.every((r) => r.key in draft)} onClick={() => keep(fromEnv)}>Keep them all here</button>
          {' '}(then Save changes): after that their lines can be deleted from the file.
        </p>
      )}
      <p className="aset-foot">Keys and passwords (payments, email, AI) stay in the secrets vault and are never shown here.</p>
    </section>
  );
}

/** "from env": the value still comes from the server's environment; a tap keeps it here (saved with Save changes). */
function FromEnv({ row, kept, onKeep }: { row: SettingRow; kept: boolean; onKeep: () => void }) {
  if (kept) return <span className="aset-env is-kept">kept here when you save</span>;
  return (
    <button type="button" className="aset-env" onClick={onKeep} title={`Now set by ${row.env ?? 'the environment'} on the server. Tap to keep this value here, then Save changes.`}>
      from env
    </button>
  );
}

function SettingLine(props: {
  row: SettingRow; value: SettingValue; onChange: (v: SettingValue) => void; disabled: boolean; kept: boolean; onKeep: () => void;
  paired?: { row: SettingRow; value: SettingValue; onChange: (v: SettingValue) => void };
}) {
  const { row, value, onChange, disabled, paired, kept, onKeep } = props;
  const id = `setting-${row.key}`;
  const words = (
    <div className="aset-words">
      <label className="aset-label" htmlFor={id}>{row.label}</label>
      <p className="aset-desc" id={`${id}-d`}>{row.description}</p>
      {(row.from === 'env' || paired?.row.from === 'env') && <FromEnv row={row.from === 'env' ? row : paired!.row} kept={kept} onKeep={onKeep} />}
    </div>
  );
  if (row.type === 'emails') {
    return (
      <div className="aset-row aset-row-list">
        {words}
        <EmailList id={id} value={(value as string[]) ?? []} onChange={onChange} disabled={disabled} label={row.label} />
      </div>
    );
  }
  return (
    <div className="aset-row">
      {words}
      <div className="aset-control">
        {paired && <NumberField row={paired.row} value={paired.value} onChange={paired.onChange} disabled={disabled} />}
        {row.type === 'bool' && (
          <span className="switch-row aset-switch">
            <input id={id} type="checkbox" switch="" role="switch" aria-describedby={`${id}-d`} checked={value === true} disabled={disabled}
              onChange={(e) => onChange(e.target.checked)} />
          </span>
        )}
        {row.type === 'number' && <NumberField id={id} row={row} value={value} onChange={onChange} disabled={disabled} />}
        {row.type === 'date' && (
          <input id={id} className="aset-date" type="date" aria-describedby={`${id}-d`} value={typeof value === 'string' ? value.slice(0, 10) : ''}
            disabled={disabled} required={!row.nullable} onChange={(e) => onChange(e.target.value)} />
        )}
      </div>
    </div>
  );
}

/** A number with its unit: "$" before dollars, "a day" after a count a day. */
function NumberField({ id, row, value, onChange, disabled }: { id?: string; row: SettingRow; value: SettingValue; onChange: (v: SettingValue) => void; disabled: boolean }) {
  const [text, setText] = useState(String(value ?? ''));
  useEffect(() => { setText(String(value ?? '')); }, [value]);
  return (
    <span className={`aset-number${row.unit === 'usd' ? ' is-usd' : ''}`}>
      {row.unit === 'usd' && <span className="aset-unit" aria-hidden="true">$</span>}
      <input id={id} type="number" inputMode={row.integer ? 'numeric' : 'decimal'} step={row.integer ? 1 : 0.01} min={row.min} max={row.max}
        aria-label={id ? undefined : row.label} value={text} disabled={disabled}
        onChange={(e) => { setText(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(Number(e.target.value))) onChange(Number(e.target.value)); }} />
      {row.unit === 'per_day' && <span className="aset-unit">a day</span>}
    </span>
  );
}

/** A list of email addresses: each one with Remove, and a field to add one (Enter adds too). */
function EmailList({ id, value, onChange, disabled, label }: { id: string; value: string[]; onChange: (v: string[]) => void; disabled: boolean; label: string }) {
  const [text, setText] = useState('');
  const add = (e?: FormEvent | KeyboardEvent) => {
    e?.preventDefault();
    const more = text.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!more.length) return;
    onChange([...new Set([...value, ...more])]);
    setText('');
  };
  return (
    <div className="aset-emails">
      {value.length === 0 ? <p className="aset-none">Nobody yet.</p> : (
        <ul className="aset-chips" aria-label={label}>
          {value.map((e) => (
            <li key={e} className="aset-chip">
              <span>{e}</span>
              <button type="button" className="aset-chip-x" aria-label={`Remove ${e}`} disabled={disabled} onClick={() => onChange(value.filter((x) => x !== e))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <div className="aset-add">
        <input id={id} type="email" placeholder="name@example.com" value={text} disabled={disabled} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (isEnter(e)) add(e); }} />
        <button type="button" className="btn btn-outline" disabled={disabled || !text.trim()} onClick={() => add()}>Add</button>
      </div>
    </div>
  );
}

/** The root admin: set on the server (SHAWARMA_OWNER_EMAIL), always an admin, never removed here. */
function OwnerRow({ owner }: { owner: string | null }) {
  return (
    <div className="aset-row">
      <div className="aset-words">
        <span className="aset-label">Owner</span>
        <p className="aset-desc">{owner ? 'Always an admin. Set on the server; it can’t be removed here.' : 'No owner is set on the server (SHAWARMA_OWNER_EMAIL). Admins below can open Admin.'}</p>
      </div>
      {owner && <span className="aset-chip aset-owner">{owner}</span>}
    </div>
  );
}
