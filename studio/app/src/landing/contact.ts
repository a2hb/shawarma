import { href } from '../i18n';
// Every way to reach us goes through the contact page (/contact): questions, suggestions, problems and
// requests (your data, a refund). No email address is published on the site.

/** Where this copy's source code is: in every public footer. A changed copy that others use over a network must offer its own source (AGPL-3.0, section 13): set VITE_SOURCE_URL when you build it. */
export const SOURCE_URL: string = import.meta.env.VITE_SOURCE_URL?.trim() || 'https://github.com/a2hb/shawarma';

/** The landing page's own pages. The app routes them; the preview uses hashes. */
export interface LandingLinks { home: string; pricing: string; privacy: string; terms: string; contact: string; learn: string; developers: string; apiDocs: string }
/** Our pages, in the page's language (getters: /ar/pricing on Arabic pages; i18n href). */
export const defaultLinks: LandingLinks = {
  get home() { return href('/'); },
  get pricing() { return href('/pricing'); },
  get privacy() { return href('/privacy'); },
  get terms() { return href('/terms'); },
  get contact() { return href('/contact'); },
  get learn() { return href('/learn'); },
  get developers() { return href('/developers'); },
  get apiDocs() { return href('/docs/api'); },
};
