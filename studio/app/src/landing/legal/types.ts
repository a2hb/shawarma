// What every language's Terms and Privacy get from the page (landing/Terms.tsx, Privacy.tsx).
import type { LandingLinks } from '../contact';

export interface LegalProps {
  links?: LandingLinks;
  /** Who runs Shawarma (operator.ts). */
  operator: string;
}
