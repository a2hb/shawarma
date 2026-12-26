// The page anyone can open to check a track's rights certificate: /certificate/<number>, and /certificate with a box for
// the number. It draws the same sheet as certificate.txt (shared/certificate.ts); the server sends the words first
// (server/src/certificates/routes.ts). Works signed out, in English and in Arabic. Never in a search engine.
import { useEffect, useState, type FormEvent } from 'react';
import { certificateId, certificatePath, certificateSheet, certificateWords, type CertificateAnswer } from '@shawarma/shared';
import { ServerError } from '../api';
import { href, lang, t } from '../i18n';
import { defaultLinks } from '../landing/contact';
import { DocPage } from '../landing/DocPage';
import { serverErrorText } from '../songs/pageError';
import { certificateFile, getCertificate } from './api';
import './certificate.css';

/** What a number looks like. */
const EXAMPLE = 'SH-XXXX-XXXX-XXXX';

function CheckBox({ error }: { error?: string }) {
  const w = certificateWords(lang());
  const [value, setValue] = useState('');
  const go = (e: FormEvent) => {
    e.preventDefault();
    // a number that cannot be one is still asked for: the page then says there is none
    if (value.trim()) window.location.assign(certificatePath(certificateId(value) ?? 'none', lang()));
  };
  return (
    <form className="ld-form cert-form" action={certificatePath(null, lang())} onSubmit={go}>
      {error && <p role="alert">{error}</p>}
      <p id="cert-about">{w.about}</p>
      <label htmlFor="cert-id" className="ld-form-label">{w.number}</label>
      <div className="cert-row">
        <input id="cert-id" name="id" type="text" dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={EXAMPLE}
          aria-describedby="cert-about" value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="ld-pill ld-pill-big">{w.see}</button>
      </div>
    </form>
  );
}

function Sheet({ c }: { c: Exclude<CertificateAnswer, { withdrawn: true }> }) {
  const w = certificateWords(lang());
  const s = certificateSheet(c, lang());
  return (
    <>
      <dl className="cert-facts">{s.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd><bdi>{f.value}</bdi></dd></div>)}</dl>
      <h2>{w.use}</h2>
      <ul>{s.use.map((u) => <li key={u.label}><strong>{u.label}</strong> {u.text}</li>)}</ul>
      <p>{s.kept}</p>
      <p>{s.own}</p>
      <h2>{w.credit}</h2>
      <p>{s.credit}</p>
      <h2>{w.sounds}</h2>
      {s.sounds.length ? <ul>{s.sounds.map((x) => <li key={x} dir="ltr">{x}</li>)}</ul> : <p>{w.noSounds}</p>}
      <h2>{w.ai}</h2>
      <p>{s.ai.join(' ')}</p>
      <p className="cert-foot">{w.foot} <a href={href('/terms#use-by-plan')}>{w.full}</a></p>
      <p><a className="ld-pill ld-pill-big" href={certificateFile(c.id)} download>{w.file}</a></p>
    </>
  );
}

export function CertificatePage({ id: raw }: { id: string | null }) {
  const w = certificateWords(lang());
  const id = raw && certificateId(raw);
  const [got, setGot] = useState<CertificateAnswer | null>(null);
  const [error, setError] = useState(raw && !id ? t('site.certificate.none') : '');
  useEffect(() => {
    document.title = `${w.title} · Shawarma`;
    if (!id) return;
    getCertificate(id).then((c) => {
      setGot(c);
      if (!('withdrawn' in c)) document.title = `${w.title}: ${c.track} · Shawarma`;
    }, (e: unknown) => setError(e instanceof ServerError && e.status === 404 ? t('site.certificate.none') : serverErrorText(e)));
  }, [id]);
  return (
    <DocPage title={w.title} links={defaultLinks} className="cert-page">
      {!raw || error ? <CheckBox error={error || undefined} />
        : !got ? <p aria-live="polite">{t('common.loading')}</p>
        : 'withdrawn' in got ? <p>{w.withdrawn}</p>
        : <Sheet c={got} />}
    </DocPage>
  );
}
