// "Invite players": the link every browser at the table opens, and the helper's link. Nothing is said here that the
// players could not see: the link shows no scene names.
import { useState } from 'react';
import { href, t } from '../../i18n';
import { Sheet } from '../Sheet';
import { closeLink, openLink, useLink } from './host';

export const roomPath = (id: string) => `/table/r/${id}`;
function Copy({ url, name, why }: { url: string; name: string; why: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); } };
  return (
    <section className="tb-link" aria-label={name}>
      <div><h3>{name}</h3><p>{why}</p></div>
      <p className="tb-address" dir="ltr">{url}</p>
      <div className="tb-row"><button type="button" className="tb-go" onClick={() => void copy()}>{copied ? t('table.copied') : t('table.copy')}</button></div>
    </section>
  );
}
/** `share`: a person's own table is played for the others from its share link: made (with a word about it) first. */
export function LinkSheet({ onClose, share }: { onClose(): void; share?: () => Promise<{ id: string; prefix: string }> }) {
  const link = useLink();
  const [failed, setFailed] = useState(false);
  const go = async () => { setFailed(false); try { await openLink(share ? await share() : undefined); } catch { setFailed(true); } };
  const url = link.kind === 'on' ? `${window.location.origin}${href(roomPath(link.keys.id))}` : '';
  return (
    <Sheet title={t('table.link')} onClose={onClose}>
      {link.kind === 'on' ? <>
        <p role="status">{!link.online ? t('table.link.away') : link.players ? t('table.link.here', { count: link.players }) : t('table.link.nobody')}</p>
        <Copy url={url} name={t('table.link.players')} why={t('table.link.playersWhy')} />
        <Copy url={`${url}#${link.keys.helperKey}`} name={t('table.link.helper')} why={t('table.link.helperWhy')} />
        <div className="tb-row"><button type="button" className="tb-go tb-soft" onClick={() => void closeLink()}>{t('table.link.close')}</button></div>
      </> : <>
        <p>{t('table.link.why')}</p>
        {share ? <p>{t('table.link.shares')}</p> : <p>{t('table.link.notBoard')}</p>}
        <div className="tb-row"><button type="button" className="tb-go" disabled={link.kind === 'opening'} aria-busy={link.kind === 'opening'} onClick={() => void go()}>{t('table.link.open')}</button></div>
        {(failed || (link.kind === 'off' && link.error)) && <p role="alert" className="tb-err">{t('table.link.failed')}</p>}
      </>}
    </Sheet>
  );
}
