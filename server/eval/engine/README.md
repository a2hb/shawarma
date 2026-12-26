# Engine benchmark and rating

Nobody hears anything here. A high rating means "no measurable fault", not "good music".

- `src/rate/`: the rating the server can call. `acceptTrack({ code, request }, { who, render, client })` gives
  `{ ok, why, rating }`. Without `render` the sound is not judged; without `client` the fit to the request is not known.
- `requests.ts`: 60 fixed requests (genres, game scenes, video beds, Arabic, edits), half `dev`, half `held`.

Needs the render page once: `cd studio/app && npx vite build -c vite.render.config.ts`.

| What | Command (from `server/`) | Paid |
|---|---|---|
| Make the 60 tracks | `npx tsx eval/engine/generate.ts base --path member` (and `--path visitor`) | yes |
| Rate a run | `npx tsx eval/engine/rate-run.ts base --judge` | with `--judge` |
| Compare two runs | `npx tsx eval/engine/rate-run.ts new --judge --than base` | with `--judge` |
| Collect the stored tracks | `OLD_OUT=<eval/out> npx tsx eval/engine/corpus.ts` | no |
| Measure them and their damaged copies | `npx tsx eval/engine/run-corpus.ts` | no |
| How far to trust the rating | `npx tsx eval/engine/calibrate.ts --half held --reasons --repeat` | no |

`judge-check.ts [--half dev|held]` (paid, about $0.06) asks the model judge about the damaged tracks. `router-probe.ts` (paid,
about $0.04) counts the router's empty answers. A key in `ANTHROPIC_API_KEY` is used before the app's key store.

Money: every paid call is booked in `eval/out/engine/spend.jsonl` and stops at `ENGINE_CAP_USD` (14.5).
Change a prompt or a check looking at `dev` only; keep it when `held` gets better.
