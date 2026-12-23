# Every check lives here. The git hook, CI and agents call these targets.
BASE ?= $(shell git rev-parse -q --verify origin/main >/dev/null && echo origin/main || echo main)
SRC = src scripts test plugin/hooks
BINARY_ALLOW ?= [.](png|jpe?g|gif|svg|ico|webp|woff2?)$$
# These print on purpose, or are generated.
export MARKERS_EXCLUDE ?= (^|/)check-markers\.sh$$|^plugin/(dist|hooks)/|^src/(cli/)?main\.ts$$|^scripts/|^docs/|^bun\.lock$$

# Rules switched off in the code. Lower it when one goes away; raising it needs a good reason.
export SUPPRESSIONS_MAX ?= 5

.PHONY: check-fast check lint limits types arch deps dead dup secrets markers workflows test diff-coverage large-files commit-msg

check-fast: large-files ## before each commit, up to 10 s
	bunx biome check --staged --error-on-warnings --no-errors-on-unmatched
	$(MAKE) --no-print-directory limits types
	gitleaks git --staged --redact --no-banner
	bash scripts/check-markers.sh --staged

check: lint limits types arch deps dead dup secrets markers workflows test diff-coverage ## before a pull request

lint: ; bunx biome check --error-on-warnings .
limits: ; bunx oxlint -c oxlint.json $(SRC)
types: ; bun run typecheck
arch: ; bunx depcruise --config .dependency-cruiser.json src
deps:
	bun audit --audit-level=high
	bun scripts/check-licenses.ts
dead: ; bunx knip
dup: ; bunx jscpd $(SRC) --min-tokens 50 --threshold 3 --ignore "**/migrations/**"
secrets: ; gitleaks git --redact --no-banner
markers: ; bash scripts/check-markers.sh --base $(BASE)
workflows:
	actionlint
	shellcheck nexo scripts/*.sh
test: ; bun run test --coverage --coverage-reporter=text --coverage-reporter=lcov --coverage-dir=coverage
diff-coverage: test ; diff-cover coverage/lcov.info --compare-branch=$(BASE) --fail-under=80

large-files: ## staged files over 1 MiB, and binaries that are not images or fonts
	@git diff --cached --name-only --no-renames --diff-filter=AM | while read -r f; do \
	  [ "$$(git cat-file -s ":$$f")" -le 1048576 ] || { echo "too large (> 1 MiB): $$f"; exit 1; }; done
	@git diff --cached --numstat --no-renames --diff-filter=AM | \
	  awk -F'\t' -v ok='$(BINARY_ALLOW)' '$$1 == "-" && $$3 !~ ok { print "binary file: " $$3; bad = 1 } END { exit bad }'

commit-msg:
	@head -1 "$(MSG)" | grep -qE '^((feat|fix|refactor|perf|test|docs|build|ci|chore|style|revert)(\([a-z0-9-]+\))?!?: .{1,72}|(fixup|squash|amend)! .+|Revert ".+|Merge .+)$$' \
	  || { echo "commit subject must follow Conventional Commits, such as: feat: short summary"; exit 1; }
