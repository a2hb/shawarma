// Imported songs (New project > Import): the project's name.
import { t } from '../i18n';

/** A project name for imported code: the file name without extension, else a dated default. */
export function importName(fileName?: string, now = new Date()): string {
  const base = fileName?.replace(/\.(strudel\.js|strudel|js|txt)$/i, '').trim();
  if (base) return base.slice(0, 100);
  return t('studio.newProject.importedOn', { date: now.toISOString().slice(0, 16).replace('T', ' ') });
}
