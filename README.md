# Nexo

[Português](README.pt-BR.md)

Nexo keeps the history behind your team's product decisions. See what changed, who approved it
and **why**, even weeks after a feature shipped.

- **Recorded while you build.** A plugin for Claude Code and Claude Desktop looks decisions up before
  the agent changes a feature, warns about conflicts and proposes what to record.
- **Approved by people.** Agents propose. Only a person approves, on the web or in Google Chat, and
  each approval points at the exact text that person saw.
- **Nothing is lost.** A decision is never edited over: it gets a new version or a successor. Whoever
  approved the old one has to agree before it is replaced.
- **Shows how you got here.** Every decision tells where it came from, and a timeline shows what
  changed in the product, in the month it was decided.
- **Shows what is missing.** A map of your features points out conflicts, missing reasons, quiet areas
  and what agents use without a recent decision.
- **Never makes up a reason.** When nobody knows why, the decision says so and names who can answer.

One server per organization, self-hosted. No language model runs on the server. Search uses words and
a small local embedding model, so no text is sent to another service.

[Preview the workspace](docs/images/nexo-dark.png) · [Design guide](DESIGN.md)

## Try it

You need Docker. This starts a throwaway server where anyone signs in with any e-mail.

```sh
docker compose -f docker-compose.try.yml up --build
```

1. Open <http://localhost:3000> and sign in as `you@example.com`, which is an administrator there.
2. In **Features**, create an area, a part of the product such as `Store`. Inside it, create a feature.
3. Choose **New decision**, fill it in, mark yourself under **Who approves** and save.
4. Approve it. It is now in force.

Nexo detects your browser language. Switch between Portuguese and English at sign-in or in the
account menu. Your account preference takes priority after sign-in. Markdown exports use the
interface language and preserve the original decision text.
The first start downloads the search model (about 130 MB). Until it arrives, search uses words only.

To erase everything: `docker compose -f docker-compose.try.yml down -v`.

## Run it for your team

You need a machine with Docker, a domain with HTTPS, and a Google Workspace organization.

1. Create the Google sign-in keys: [docs/google-setup.md](docs/google-setup.md).
2. `cp .env.example .env` and fill in `PUBLIC_URL`, `POSTGRES_PASSWORD`, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `ALLOWED_DOMAINS` and `ADMIN_EMAILS`. Leave `DEV_LOGIN` empty.
3. `docker compose up -d --build`. The server listens on `127.0.0.1:3000`.
4. Point your HTTPS proxy at it. With [Caddy](https://caddyserver.com):

   ```
   decisions.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

5. Sign in with an address from `ADMIN_EMAILS`. The **First steps** page takes you through adding the
   areas, inviting people with a profile, and copying the message for the team chat.
6. Set up [backups](docs/backup.md).

To update: `git pull && docker compose up -d --build`. The database is migrated on start.

## Access profiles

| Profile       | What they can do                                                                |
| ------------- | ------------------------------------------------------------------------------- |
| Reader        | Reads everything. Approves, contests, explains or acknowledges only when chosen |
| Contributor   | Also records, edits and replaces decisions                                      |
| Manager       | Also adds areas, organizes features and invites readers and contributors        |
| Administrator | Also changes profiles, removes access, hides text and exports                   |

The rules are the same on the site, through agents and in Google Chat. Whoever signs in without an
invitation gets the profile in `DEFAULT_ROLE`. Only accounts of `ALLOWED_DOMAINS` get in, invited or not.

## Connect the agents

Your server hands out the plugin itself, with its own address filled in. Nobody needs access to this
repository. Each person needs Node.js 18 or later, and finds this ready to copy in **First steps**.

**Claude Code.** In a terminal:

```sh
claude plugin marketplace add https://decisions.example.com/plugin.git
claude plugin install decision-tracker@decision-tracker
```

The first time the agent needs the server it shows a link and a code: open the link, check the code and
confirm. After updating the server, `claude plugin marketplace update` brings the new plugin.

**Claude Desktop.** Download `https://decisions.example.com/nexo.mcpb` and open it with Claude Desktop. It
brings the tools, but not the session hook that makes Claude Code look decisions up on its own.

What agents can do: search, read, propose decisions, replacements and revocations, create features and
add links. What they cannot do: approve, contest or acknowledge. There is no tool for it, and the server
refuses it.

## Import decisions from cards

With the Linear connector (or another card tracker's) turned on in Claude, ask: "import the decisions from
project X". The agent reads descriptions and comments, proposes the features first and then the decisions,
at most 10 at a time, and saves only what you confirm. A card with a choice and no reason goes in with the
reason pending; a card with only the question goes in as open; a card already imported is pointed out, not
duplicated. Nothing applies until someone approves it.

The server never talks to Linear and holds no key for it. In Claude Desktop, use the `importar` prompt.

## Good to know

- Every member reads every decision. Do not record personal data or secrets. An administrator can hide
  text that should not be there, in every version, but not in messages already sent to Chat or in backups.
- Keep the quote that supports a decision and a link to the source, not the whole document.
- To show features in use without new decisions, the server keeps the day an agent last looked each feature
  up. It keeps neither who asked nor what they asked.
- **Administration → Export everything** downloads every decision as Markdown and JSON.
- `GET /healthz` answers 200 when the server and its database are up.

## Develop

```sh
docker compose -f docker-compose.dev.yml up -d
bun install
cp .env.example .env   # then set DEV_LOGIN=1
bun run dev
```

`bun test` runs everything against a real Postgres in Docker; `bun run test:fast` reuses the development
one. After changing `src/cli`, run `bun run build:cli` and commit `plugin/dist/cli.mjs`.

The checks every change goes through, and the tools they need, are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE). See also [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
