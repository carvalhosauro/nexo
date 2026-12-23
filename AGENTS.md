# Working in this repository

Asked to install, update or repair a Nexo server for a team? Follow [docs/install.md](docs/install.md), not this
page.

After cloning: `bun install`, then `lefthook install`.

- `make check-fast` runs before every commit (the hook calls it). It takes a few seconds.
- `make check` runs everything CI runs. Use it before opening a pull request.
- `bun run test:fast` runs the tests against the development database (`docker-compose.dev.yml`).
- After changing `src/cli`, run `bun run build:cli` and commit `plugin/dist/cli.mjs`.

Tools to install: [lefthook](https://lefthook.dev), make,
[gitleaks](https://github.com/gitleaks/gitleaks), [actionlint](https://github.com/rhysd/actionlint),
[shellcheck](https://www.shellcheck.net) and `diff-cover` (`pipx install diff-cover`).

## Limits

| What                                   | Limit                                            |
| -------------------------------------- | ------------------------------------------------ |
| Cyclomatic, cognitive complexity       | 10, 15                                           |
| Lines in a function                    | 60; 250 in screens and route lists; 100 in tests |
| Lines in a file, parameters, nesting   | 400, 5, 4                                        |
| Duplication, coverage of changed lines | 3%, 80%                                          |

When a check fails, change the code, not the limit. A suppression needs a reason beside it.

## Boundaries

`.dependency-cruiser.json` lists which part may import which; anything else fails. In short:
`db ← decisions ← auth ← chat ← jobs`, with `web` and `http` on top, and `cli` using only the
types and schemas of `decisions`. A new folder in `src` needs an entry.

Interface text lives in `src/i18n-pt.ts` and `src/i18n-en.ts`, and `src/i18n-people.ts` for profiles
and first steps. `DESIGN.md` describes the look.
Examples and tests use invented people and companies only.
