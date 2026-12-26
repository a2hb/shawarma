import { Mark } from '../brand/Mark';
import { href, t } from '../i18n';

/** The name in a track page's header (a shared track, the daily track): the public pages' own, the mark on its tile. */
export function SiteBrand() {
  return <a href={href('/')} className="song-brand" aria-label={t('chat.trackPage.home')}><span className="song-brand-tile"><Mark size={30} /></span> Shawarma</a>;
}
