# Contributing

Thank you for helping. Issues and pull requests are welcome in English or Portuguese.

## Before you start

- **A bug or a small fix:** open a pull request directly.
- **A new feature or a change in how something works:** open an issue first, so nobody writes code that will not
  be merged.
- **A security problem:** do not open an issue. See [SECURITY.md](SECURITY.md).

## Make the change

Fork the repository, create a branch, and set it up as described in [Develop](README.md#develop).
[AGENTS.md](AGENTS.md) lists the tools to install, the limits on size and complexity, and which part of the code
may import which. It applies to people and to AI agents. [DESIGN.md](DESIGN.md) describes the look.

- Write a test that fails before your change and passes after it.
- Put interface text in both languages.
- Use invented people and companies in examples, tests and images.
- Run `make check` before you open the pull request. It runs what CI runs.

## Open the pull request

- Keep it to one subject. Small ones are reviewed sooner.
- Write the title as a [Conventional Commit](https://www.conventionalcommits.org), such as
  `fix: keep the filter after signing in`. It becomes the commit in `main`.
- Every check must pass and every conversation must be resolved. The maintainer reviews and merges.
- You may use AI tools. You answer for what you send: read it and test it first.

Contributions are published under the [MIT license](LICENSE) of the project. Everyone follows the
[code of conduct](CODE_OF_CONDUCT.md).
