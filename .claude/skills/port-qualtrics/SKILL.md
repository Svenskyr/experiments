---
name: port-qualtrics
description: Port Qualtrics surveys and experiments (.qsf exports, saved survey pages) to this site as archival demos under /archive, so a paper can link to what participants saw. Use whenever the task involves a .qsf file, a Qualtrics survey or its captured HTML, the CASP experiments, files named *.port.json, or the archived-survey renderer, flow engine, themes, or reader controls, even if the user only says "port the next survey" or "fix the archive demo".
---

# Porting Qualtrics surveys

The goal is a faithful record: a reader sees and can operate what participants saw. No data is
collected. Keep the original wording exactly, including its mistakes; report mistakes to the user
instead of fixing them.

## Files

| Path | Contents |
| --- | --- |
| `references/` (repo root, gitignored) | `.qsf` exports and captured pages. Private: see below. |
| `src/routes/archive/<paper>/_surveys/<id>.port.json` | Hand-written port config, one per survey |
| `src/routes/archive/<paper>/_surveys/<id>.json` | Generated survey. Change the config and re-extract; do not edit. |
| `src/lib/exp/qualtrics/v1/Survey.ts` | Data model of the generated JSON |
| `src/lib/exp/qualtrics/v1/flow.ts` | Flow engine: pages, visibility, randomization, piped text, treatment switching |
| `scripts/qsf.ts` (in this skill) | The tool used below |

Read [qsf-format.md](qsf-format.md) before changing the extractor, or when a survey uses a feature
it rejects.

## Private data

Exports can contain participant data in unexpected places. One CASP survey has hundreds of real
student IDs inside a branch condition. So:

- Keep `.qsf` files and captures in `references/`. Never commit them or copy them into `src/`.
- Run `inspect` before opening an export. Do not print condition values it flags as long.
- Remove such logic with `dropFlow`, and add a `forbid` pattern so it cannot come back.
- Replace live sign-up and completion codes with `replace`. Redirects keep only the host name.

## Workflow

Run from the repo root. `Q=.claude/skills/port-qualtrics/scripts/qsf.ts`

1. **Inspect.** `bun $Q inspect references/<file>.qsf` lists types, scripts, flow IDs, and places
   to check for private data.
2. **Configure.** Write `<id>.port.json`. Copy a CASP config as a start; fields are below.
3. **Extract.** `bun $Q extract <id>.port.json`. It writes nothing if there is an error, and lists
   all errors at once. Resolve warnings from the captures or ask the user; do not invent text.
4. **Walk the paths.** `bun $Q paths <id>.json`. Every question should be shown, except those
   whose condition is always false in the original. Explain any other.
5. **Check captures.** `bun $Q captures <id>.json references/<folder>` shows which questions and
   question types have no saved page.
6. **Render.** Build only the question types, behaviors, and theme this survey needs that do not
   exist yet. Match the captured page's markup and computed styles.
7. **Compare.** Open each page in every treatment beside its capture: text, spacing, control
   appearance, error messages, and custom behavior. Tell the user which pages had no capture.

After changing `flow.ts` or `qsf.ts`, run
`bun test ./.claude/skills/port-qualtrics/scripts/flow.test.ts`, then repeat steps 3 and 4 for
every survey.

## Port config

| Field | Use |
| --- | --- |
| `id`, `source`, `title` | Output name; path to the `.qsf` relative to the config; page title |
| `controls` | Reader controls. Each option fixes randomizer outcomes (`picks`: randomizer ID → child IDs) or URL fields (`fields`). |
| `dropFlow` | Flow ID → reason. Removes the element and its children. |
| `forbid`, `allow` | Patterns that must not appear in the output, and exact exceptions |
| `replace` | `{ pattern, with, reason }`, applied to all HTML |
| `behaviors` | Question ID → component for its JavaScript, or `{ "ignore": reason }` |
| `headerScript` | How the survey's header script was ported |
| `messages` | Text of library messages. Exports contain only their IDs; warnings give the key. |

A behavior is `{ "kind": …, …props }`. `fromJs` fills props from the script with a regex's first
group, so long HTML inside a script is not copied by hand. Kinds in use:

| Kind | Does |
| --- | --- |
| `disclosure` | Button that shows and hides `html` |
| `timed-sums` | Math task: counts down, scores, advances at zero. Losing focus costs 5 s and speeds the clock by 1.3× per loss until focus returns; reloading costs 10 s. |
| `comprehension-check` | Colors each choice right or wrong; blocks Next until exactly the correct choices are selected |
| `sum-to-total` | Shows the running sum; blocks Next until it equals `total` |
| `copy-code` | Copies a code and confirms |

Read the original script before reusing a kind; similar scripts can differ. Reimplement the effect
in Svelte. Do not emulate the Qualtrics JavaScript API or run the original script.

## Rendering

- No study gate, cookies, database, or sync. These pages are not experiments under
  `src/routes/exp/`, so Part 1 of the style guide does not apply. Parts 2–4 do.
- Keep answers in browser memory. Say on the page that nothing is recorded.
- The site's `root.css` styles headings, paragraphs, and `details` globally. Isolate the survey
  from it; a difference from the capture is often this.
- Keep reader controls outside the survey frame, so it is clear what participants did not see.
- End pages stay on the site. Say where participants were sent.

### Switching treatment

Readers can change any control mid-survey without restarting:

1. Keep one `Session`. Derive pages with `resolvePages(survey, session)`; never store the path.
2. When the reader navigates, store a `Position`: the page key and the current path's keys.
3. On a change, call `applyOption`, resolve again, and show the page `relocate` returns.
4. If `moved` is true, show a short notice beside the controls. Do not ask for confirmation.
5. Do not update `Position` on a switch. Switching back then returns to the original page.

Answers are kept by question ID. Pages beyond the current one assume no further answers, so a path
can look short until a question such as consent is answered.

Sending every treatment to the browser is fine here because the study is over. Never reuse this
engine for a live experiment.
