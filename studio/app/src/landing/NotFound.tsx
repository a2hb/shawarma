// The page for any address that is not one of ours (an old or mistyped link): the site's header and
// footer, one line, and the ways on. The server sends it with a 404 status (server/src/http/appStatic.ts).
import { DocPage, type DocPageProps } from './DocPage';
import { defaultLinks } from './contact';
import { t } from '../i18n';

export function NotFound({ links = defaultLinks }: DocPageProps) {
  return (
    <DocPage title={t('site.notFound.title')} links={links} className="ld-404">
      <p>{t('site.notFound.text')}</p>
      <ul className="ld-404-links">
        <li><a href={links.home}>{t('site.nav.home')}</a></li>
        <li><a href={links.learn}>{t('site.nav.learn')}</a></li>
        <li><a href={links.pricing}>{t('site.nav.pricing')}</a></li>
      </ul>
    </DocPage>
  );
}
