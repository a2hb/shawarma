// The "/" menu above the message box: the server's commands that match what is typed, in their groups.
import type { SlashCommand } from '@shawarma/shared';
import { grouped } from './slash';
import { t } from '../i18n';

export function SlashMenu(props: { matches: SlashCommand[]; active: number; onPick(c: SlashCommand): void; onHover(i: number): void }) {
  if (!props.matches.length) return <div className="slash-menu" id="slash-menu" role="listbox" aria-label={t('chat.slash.label')}><p className="slash-empty">{t('chat.slash.none')}</p></div>;
  let i = -1;
  return (
    <div className="slash-menu" id="slash-menu" role="listbox" aria-label={t('chat.slash.label')}>
      {grouped(props.matches).map((g) => (
        <div key={g.group} className="slash-group" role="group" aria-label={g.group}>
          <div className="slash-group-name">{g.group}</div>
          {g.commands.map((c) => {
            const at = ++i;
            return (
              <button key={c.name} type="button" role="option" aria-selected={at === props.active} id={`slash-${c.name}`}
                className={`slash-item${at === props.active ? ' active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}   // keep the focus in the message box
                onMouseEnter={() => props.onHover(at)} onClick={() => props.onPick(c)}>
                <span className="slash-name"><bdi dir="ltr">/{c.name}</bdi></span>
                <span className="slash-hint">{c.hint}</span>
                {c.locked && <span className="slash-lock">{c.locked}</span>}
              </button>
            );
          })}
        </div>
      ))}
      <p className="slash-keys">{t('chat.slash.keys')}</p>
    </div>
  );
}
