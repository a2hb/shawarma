// Standalone preview of the signed-out pages, without the server: /landing-preview.html.
// #pricing, #privacy and #terms show those pages.
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '@fontsource-variable/geist-mono';
import '../app.css';
import type { LandingLinks } from './contact';
import { Landing } from './Landing';
import { Pricing } from './Pricing';
import { Privacy } from './Privacy';
import { Terms } from './Terms';

const params = new URLSearchParams(location.search);
const links: LandingLinks = { home: '#', pricing: '#pricing', privacy: '#privacy', terms: '#terms', contact: '#contact', learn: '/learn', developers: '/developers', apiDocs: '/docs/api' };

function Preview() {
  const [page, setPage] = useState(location.hash.slice(1));
  useEffect(() => {
    const on = () => setPage(location.hash.slice(1));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  if (page === 'pricing') return <Pricing signInHref="#" links={links} />;
  if (page === 'privacy') return <Privacy links={links} />;
  if (page === 'terms') return <Terms links={links} />;
  return <Landing signInHref="#" error={params.get('error') ?? undefined} links={links} />;
}

createRoot(document.getElementById('root')!).render(<Preview />);
