// Search commands for the shawarma CLI: fetch-model, eval-search.
// Each takes the arguments after the command name and resolves to an exit code.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReport, loadQueries, referenceQueries, runReferenceEval } from './eval';
import { DEFAULT_MODEL, fetchModel, MODELS, MODELS_DIR, verifyModel, type ModelKey } from './models';

export type SearchCommand = (args: string[]) => Promise<number>;

const EVAL_QUERIES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../eval/search-queries.json');

/** --name value / --flag parsing. */
export function parseArgs(args: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < args.length; i++) {
    const m = args[i].match(/^--([\w-]+)(?:=(.*))?$/);
    if (!m) throw new Error(`unexpected argument "${args[i]}"`);
    if (m[2] !== undefined) out[m[1]] = m[2];
    else if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) out[m[1]] = args[++i];
    else out[m[1]] = true;
  }
  return out;
}

function modelList(v: string | true | undefined, fallback: ModelKey[]): ModelKey[] {
  if (v === undefined) return fallback;
  if (v === true || v === 'all') return Object.keys(MODELS) as ModelKey[];
  const keys = v.split(',').map((s) => s.trim());
  for (const k of keys) if (!(k in MODELS)) throw new Error(`unknown model "${k}"; use one of: ${Object.keys(MODELS).join(', ')}`);
  return keys as ModelKey[];
}

/** fetch-model [--model jina-code|nomic-text|all] [--verify]: download the pinned files and check SHA-256. */
const fetchModelCmd: SearchCommand = async (args) => {
  const a = parseArgs(args);
  const keys = modelList(a.model, [DEFAULT_MODEL]);
  let bad = 0;
  for (const k of keys) {
    const spec = MODELS[k];
    if (!a.verify) {
      console.log(`${spec.repo} @ ${spec.revision.slice(0, 12)} -> ${MODELS_DIR}`);
      await fetchModel(spec, { log: (s) => console.log(`  ${s}`) });
    }
    const problems = await verifyModel(spec);
    if (problems.length) { bad++; console.error(`${spec.repo}: ${problems.join('; ')}`); }
    else console.log(`${spec.repo}: all ${Object.keys(spec.files).length} files match the pinned SHA-256`);
  }
  return bad ? 1 : 0;
};

/** eval-search [--queries file] [--verbose]: recall@5 and MRR of the check service's /reference (CHECK_SERVICE_URL). */
const evalSearchCmd: SearchCommand = async (args) => {
  const a = parseArgs(args);
  const all = await loadQueries(typeof a.queries === 'string' ? a.queries : EVAL_QUERIES);
  const queries = referenceQueries(all);
  console.log(`${queries.length} of ${all.length} queries expect a function or doc (the rest expected example songs, which are no longer indexed)`);
  console.log(formatReport(await runReferenceEval(queries), queries, !!a.verbose));
  return 0;
};

export const searchCommands: Record<'fetch-model' | 'eval-search', SearchCommand> = {
  'fetch-model': fetchModelCmd,
  'eval-search': evalSearchCmd,
};
