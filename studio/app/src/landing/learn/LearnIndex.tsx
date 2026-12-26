// /learn: the guides to the music code, then the five lessons and the chat commands, then questions. The words are
// per language (content/learnIndex, course and chatCommands). The commands stand in the page as the server writes
// them (seo/commands.json, kept equal to the server's by server/src/commands/publicList.test.ts), so they are there
// without scripts; when the page loads, seo/commandsList.ts asks the server again (a signed-in person's plan opens
// some).
import type { SlashCommand } from '@shawarma/shared';
import { byLang } from '../../i18n/content';
import COMMANDS from '../../seo/commands.json';
import { commandsHtml } from '../../seo/commandsList';
import { CHAT_COMMANDS_AR } from './content/chatCommands.ar';
import { CHAT_COMMANDS_EN } from './content/chatCommands.en';
import { COURSE_AR } from './content/course.ar';
import { COURSE_EN } from './content/course.en';
import { LEARN_INDEX_AR } from './content/learnIndex.ar';
import { LEARN_INDEX_EN } from './content/learnIndex.en';
import { guides, LearnPage, TryIt, type LearnPageProps } from './LearnPage';
import { learnFaqFor } from '../faq';
import { t } from '../../i18n';

export function LearnIndex({ links }: LearnPageProps) {
  const c = byLang({ en: LEARN_INDEX_EN, ar: LEARN_INDEX_AR });
  const course = byLang({ en: COURSE_EN, ar: COURSE_AR });
  const commands = byLang({ en: CHAT_COMMANDS_EN, ar: CHAT_COMMANDS_AR });
  return (
    <LearnPage path="/learn" title={c.title} links={links} lede={c.lede()}>

      <ol className="ld-guides">
        {guides().map((g) => (
          <li key={g.path}>
            <a href={g.href}><span className="ld-guide-name">{g.name}</span><span className="ld-guide-blurb">{g.blurb}</span></a>
          </li>
        ))}
      </ol>

      <section aria-labelledby="lessons">
        <h2 id="lessons">{course.title}</h2>
        <p>{course.lede()}</p>
        <course.Body />
      </section>

      <section aria-labelledby="chat-commands">
        <h2 id="chat-commands">{commands.title}</h2>
        <p>{commands.lede()}</p>
        <div className="ld-commands" data-commands="" dangerouslySetInnerHTML={{ __html: commandsHtml(byLang(COMMANDS) as SlashCommand[]) }} />
      </section>

      <section className="ld-faq" aria-labelledby="learn-faq">
        <h2 id="learn-faq">{t('learn.questions')}</h2>
        <dl>{learnFaqFor().map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>)}</dl>
      </section>

      <TryIt links={links} />
    </LearnPage>
  );
}
