// /table/b/<id>: a board another game master shared (server/src/table/boards.ts). It plays as it is, with no account;
// "Make it yours" puts a copy in this browser (or the account) and the page goes on as their own table.
import { useEffect, useState } from 'react';
import { BOARD_ID, type Night } from '@shawarma/shared';
import { Mark } from '../../brand/Mark';
import { href, t } from '../../i18n';
import { getRuntime, setSoundPacks } from '../../runtime/client';
import { serverErrorText } from '../../songs/pageError';
import { tableChecks } from '../checks';
import { PublicRoom } from '../PublicRoom';
import '../table.css';
import { getBoard, setSharing } from './share';
import { loadNights } from './store';

/** What stands where the id should be, a mistyped one too: that address says the board is not shared, not the home page. */
export const boardIdOf = (path: string) => /^\/table\/b\/([^/]+)\/?$/.exec(path)?.[1] ?? null;
type Load = { kind: 'loading' } | { kind: 'ok'; night: Night } | { kind: 'gone' } | { kind: 'error'; message: string };

export function SharedBoardPage({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    (BOARD_ID.test(id) ? getBoard(id) : Promise.resolve(null)).then((b) => {
      if (!b) { document.title = t('table.board.goneTitle'); setLoad({ kind: 'gone' }); return; }
      document.title = b.night.name ? t('table.board.pageTitle', { name: b.night.name }) : t('table.board.pageTitleNoName');
      setSoundPacks('hosted', b.packsUrl ?? null);
      getRuntime().setPrecheck(tableChecks(null));
      setSharing(true);
      void loadNights(b.signedIn);
      setLoad({ kind: 'ok', night: b.night });
    }).catch((e: unknown) => setLoad({ kind: 'error', message: serverErrorText(e) }));
  }, [id]);
  if (load.kind === 'ok') return <main className="tb-alone"><PublicRoom board={{ id, night: load.night }} /></main>;
  if (load.kind === 'loading') return <div className="tb-alone"><div className="tb-gone" role="status"><p>{t('common.loading')}</p></div></div>;
  return (
    <main className="tb-alone"><div className="tb-gone">
      <a className="tb-home" href={href('/')} aria-label={t('chat.trackPage.home')}><Mark size={30} /></a>
      <h1>{t(load.kind === 'gone' ? 'table.board.gone' : 'chat.trackPage.loadFailed')}</h1>
      <p>{load.kind === 'gone' ? t('table.board.goneWhy') : load.message}</p>
      <a className="tb-go" href={href('/table')}>{t('table.board.toTable')}</a>
    </div></main>
  );
}
