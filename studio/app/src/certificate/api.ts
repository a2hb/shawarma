// A track's rights certificate as the server gives it (server/src/certificates/routes.ts): the public one by its number,
// and the owner's card for one track.
import type { Certificate, CertificateAnswer } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { langHeaders } from '../i18n';

/** /certificate, /certificate/<number>. */
const PATH = /^\/certificate(?:\/([^/]+))?\/?$/;
export const isCertificatePath = (p: string) => PATH.test(p);
export const certificateIdOf = (p: string) => PATH.exec(p)?.[1] ?? null;

export interface CertificateCardView { certificate: (Certificate & { showName: boolean }) | null; /** It is of the newest saved version. */ current: boolean }

async function call<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { ...langHeaders(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
}
const mine = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/certificate`;
export const getCertificate = (id: string) => call<CertificateAnswer>(`/api/certificates/${encodeURIComponent(id)}`);
export const certificateFile = (id: string) => `/api/certificates/${encodeURIComponent(id)}/file`;
export const getTrackCertificate = (projectId: string) => call<CertificateCardView>(mine(projectId));
export const makeTrackCertificate = (projectId: string) => call<CertificateCardView>(mine(projectId), 'POST', {});
export const showMakerName = (projectId: string, showName: boolean) => call<CertificateCardView>(mine(projectId), 'PUT', { showName });
