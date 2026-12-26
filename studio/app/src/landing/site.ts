// What every public page's header needs to know about the build: whether the editor is open yet
// (coming-soon builds show "Get notified" instead of sign-in) and where sign-in goes. seo/render.tsx
// provides it for the prerender; the app's own routes use the defaults.
import { createContext, useContext } from 'react';

/** `path`: the page's own path, marked as the current page in the header. */
export interface SiteOptions { comingSoon: boolean; signInHref: string; path?: string }
export const SiteContext = createContext<SiteOptions>({
  comingSoon: false, signInHref: '/auth/google', path: typeof window === 'undefined' ? undefined : window.location.pathname,
});
export const useSite = () => useContext(SiteContext);
