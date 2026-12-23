# Design

## Source of truth

Active · 2026-12-23. Covers sign-in, first steps, access profiles, decisions, features, timeline, coverage map, review queue,
editing and administration.
The product model comes from README.pt-BR.md, src/web/routes.tsx and src/decisions/read.ts.
Existing behavior is documented in test/web-read.test.ts, test/web-write.test.ts and src/web/app.js.
The visual direction takes inspiration from Linear. See the local demo in
[dark mode](docs/images/decision-en-dark.webp), [light mode](docs/images/decision-en-light.webp) and
[on mobile](docs/images/nexo-mobile-home.png). The sign-in screens for
[desktop](docs/images/nexo-login.png) and [mobile](docs/images/nexo-mobile.png) show
development mode. Production uses the Google sign-in button.

## Brand

Nexo connects an outcome with its rationale, people and earlier versions. The folded N in
[src/web/icon.svg](src/web/icon.svg) is the shared mark. Use “Toda decisão tem uma história.”
in Portuguese and “Every decision has a story.” in English. The layered illustration at sign-in represents the history
behind a decision. Keep the name identical in both languages. Use the display name in product
surfaces and retain decision-tracker as the integration identifier.

## Product goals

Make it fast to find a decision, understand whether it applies and act on a request.
Success means a reader can see status, open the source and get back to the list, and a reviewer
can tell which version needs attention. Every chart answers a question and leads somewhere:
how the decisions split, when they were made, how much of an area is recorded.

## Personas and jobs

Product and engineering teams look up prior choices during development. Reviewers approve or
contest exact revisions, often on a phone. Readers look up and answer when asked. Managers
organize areas, features and invitations. Administrators also decide who can do what.

## Information architecture

Use a persistent workspace sidebar on desktop and compact labeled navigation on mobile.
Keep decisions at /, features at /features, their map at /features/map, recent changes at /timeline,
pending work at /queue and creation at /new. A feature at /f/:id shows its own timeline. Show /admin to managers
and administrators, and never show an action the profile does not allow. /welcome is where a first
sign-in lands; it stays in the account menu.
Group language and sign-out with the current account. Keep filters in shareable URLs.
Lead detail pages with status, title, choice and rationale, then participants and history.

## Design principles

Use the density and keyboard access of a developer tool. Keep one primary action per task.
Prefer visible search and legible summaries over packing more rows into a screen.

## Visual language

Use charcoal and cool white surfaces with iris accents.

| Role           | Light     | Dark      |
| -------------- | --------- | --------- |
| Workspace      | `#FFFFFF` | `#101113` |
| Navigation     | `#F7F8FA` | `#151619` |
| Body text      | `#202127` | `#F1F1F4` |
| Primary action | `#6152D6` | `#6857DF` |
| Link           | `#5545C1` | `#B4AAFF` |

Follow the system color scheme until the reader picks a theme. Give sign-in a dark canvas.
Use a tight system sans for headings, regular body text and tabular decision IDs.
Use a 4px spacing rhythm, 6–10px control radii, fine dividers, subtle hover fills and short
transitions. Reserve shadows for overlays. Use consistent outline icons. Pair status colors with
distinct symbols and words.

## Components

src/web/styles.css owns tokens and responsive rules. Layout owns navigation, branding and the
account menu. Reuse DecisionCard, StatusBadge, Select, Flash, Pop and existing form controls.
Search groups the query, filters and result count. Preserve plain form submission.

## Long pages

The bar at the top never scrolls away: it names the page, shows its state and holds its actions, with the
less common ones behind “Mais ações”. On a phone the logo scrolls away; the menu stays, with the bar under
it on pages that have actions. Inside a long page, the heading of the current area, month or version stays
under the bar, and so does the search. A phone on its side pins nothing. Rules live in the pinned layer.

## Charts and people

src/web/charts.tsx draws SVG on the server, without scripts. Filled marks use the --fill tokens, checked
for color blindness on both surfaces; status colors keep their icon and word in the legend. Columns are
one hue, with the current month stronger, and only the highest and the current one carry a number. The
same figures are in the accessible name. Charts leave the home page during a search.

A person is a circle with initials plus the name: the color only helps to tell them apart. On a decision,
each person shows what they did or still owe. People are tagged with chips; typing narrows them, and
whoever is tagged stays in sight. First steps are read from what happened, never ticked by hand.

## Coverage map

The server draws the map as SVG, so it works without scripts and under the strict CSP. A circle grows
with the number of decisions. Its color, icon and accessible name give the health; an outline alone
means no decisions, a faded circle means quiet and a thick one means in use without a recent decision.
Solid lines are dependencies and dashed lines are conflicts. The board fills the screen: drag to move,
Ctrl and wheel or pinch to zoom, arrows, + and - from the keyboard, and “Ir para uma feature” to jump to
a circle by name. src/web/board.js moves only the viewBox. “O que falta” comes first in the page and says in
text everything that needs work, in groups that open one at a time. A click opens a summary; without scripts it opens the feature.
Order comes from ids, so the drawing does not move when a feature is renamed. Never show who
looked a feature up.

## Accessibility

Target WCAG AA contrast, visible focus, a skip link, named controls and semantic headings.
Keep shortcuts out of text input and preserve Escape dismissal of overlays. Respect reduced motion.
Read status aloud through its text. Hide decorative geometry from screen readers.

## Responsive behavior

Collapse the sidebar on narrow tablets and phones. Stack filters and metadata where needed,
allow long titles to wrap and keep form actions in reach. Aim for 44px touch controls.
Hover can reinforce a link but must never be required.

## Interaction states

Use normal browser navigation during loads. Show actionable empty results and a first-use path.
Preserve input and expose errors on failed saves. Keep success messages brief and guard against
duplicate submissions. Keep pending, contested and replaced decisions distinct. Do not imply
offline saves.

## Content voice

Write direct, short Portuguese and English. Name the action and its consequence. Distinguish
a proposal from a binding decision. State when a rationale is missing.

## Implementation constraints

Use Hono JSX, local assets and progressive enhancement. Maintain strict CSP, no external fonts
or new dependencies. Test both locales, light and dark workspaces, mobile and desktop layouts,
authenticated and anonymous flows, including native forms without JavaScript.

## Open questions

- [ ] Product owner to check name and domain availability before a public launch.

## Interaction inventory

| Entity                   | Actions and states                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Decisions and revisions  | Search, filter, create, edit, open history and copy a link. Mark superseded and revoked items and retain their audit trail.   |
| Reviews and dependencies | Approve, contest, acknowledge, link or unlink. Show pending work in the queue and a finished state when it clears.            |
| Areas and features       | Created, renamed, moved and joined from the features list, inside their area. Say what each is. Confirm merges and deletions. |
| Features and coverage    | List by area or see the map. Show health, the last decision, quiet features and those in use without a recent decision.       |
| Timelines                | Read the story of a decision, a feature or the product. Filter by area and feature, load older months.                        |
| People                   | Invite, change role, deactivate or reactivate. Show inactive membership and confirm loss of access.                           |
| Drafts and preferences   | Expand optional inputs, add rows, flag invalid fields, protect unsaved work, switch language and undo theme changes.          |

Keep applied filters visible as part of the search form. Float transient actions above it.
Use 240 ms ease-out to open and 150 ms ease-in to close. Respect reduced motion and keep native
controls usable without scripts. Only offer Undo when the previous state can actually be restored.

## Motion

Motion says where something came from and what changed. It never makes anyone wait.

- **Between pages** (`travel.js`, 260 ms): the menu and the bar stay. Going deeper (list, feature,
  decision, versions) comes from the right, going back from the left, anything else fades. The
  title of a line travels to become the title of its page. Browsers without page transitions
  just change page.
- **After an action:** the page keeps its height, the part that changed is tinted for about 1.6 s
  and, for an approval, the check is drawn beside your name. The state only stands out when it
  changed. `data-done` on the decision says which action it was.
- **Messages:** 5 s, or 8 s with Undo, where a thin line shows the time left. Pointing at or
  focusing the message pauses it.
- **Charts** draw themselves the first time a page is opened in a tab, not on every visit.
- **Slow pages:** a line at the top appears when a click has no answer after 300 ms.
- **Controls** never change size when chosen. Under reduced motion all of this is still.

## Reference components

The Nexo controls use Hono markup and native browser behavior. The following three
ref-library patterns share existing colors, icons and keyboard conventions.

- **sibling-switcher** opens from the decision title in 200 ms and closes in 140 ms.
  Use `[` and `]` or the two arrow buttons. The current tab hands off ordered IDs from
  search, queue or feature timeline. The server supplies current labels on demand.
  A direct visit uses recent decisions and includes the open decision.
- **popover-picker** opens in 220 ms and closes in 150 ms. Leave 6 px to the field and
  8 px to the viewport edge. Search area, feature and person filters. Quick-create in
  the decision editor stages a feature for the existing save transaction.
- **warm-tooltips** uses a 450 ms initial wait, 40 ms between controls and a 700 ms
  cooldown. Keep labels available to assistive technology independently of hover.
