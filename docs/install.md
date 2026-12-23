# Install Nexo for a team

One command installs it, and `./nexo check` says at any time what works and what to do next. The steps are
the same for a person and for an AI agent. An agent should also read [For agents](#for-agents).

## What you need

- A Linux machine that stays on, with [Docker](https://docs.docker.com/engine/install/) and its Compose
  plugin, git and curl. 2 GB of memory and 5 GB of free disk are enough for a team.
- An HTTPS address people can open. Choose one:

| You have                                    | Option              | What it takes                                                                          |
| ------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------- |
| A domain and a machine on the internet      | `--https caddy`     | A DNS record for the name pointing to the machine, and ports 80 and 443 open            |
| [Tailscale](https://tailscale.com) at work  | `--https tailscale` | HTTPS certificates enabled in the Tailscale admin console. Only your network gets in    |
| A proxy or tunnel already running           | `--https proxy`     | Point it at `127.0.0.1:3000`                                                            |

  A name that exists only inside your network, such as `nexo.localhost` or `nexo.lan`, is good for a rehearsal and
  not for a team: no public authority certifies it, so browsers warn and `./nexo check` keeps failing that one line.
- A way in for people. Without any setup, Nexo makes **one-time links**: you invite someone and send them their
  link. With Google Workspace, people can **sign in with Google** instead: [google-setup.md](google-setup.md).
  You can start with links and turn Google on later; people keep their history if the e-mail is the same.

## Install

```sh
git clone https://github.com/carvalhosauro/nexo.git nexo && cd nexo
./nexo setup --url https://decisions.example.com --admin you@example.com
```

It writes `.env`, builds, starts, gets the certificate, checks everything and prints a link for the first
administrator. Open that link yourself: whoever opens it becomes the administrator.

The command ends with exit code 0 only when every check passed. On a new domain, the DNS record can take a while:
run `./nexo check` again later.

Run `./nexo setup` again to change something. What you leave out stays as it is, and a link still to be opened
keeps working. `./nexo link` makes another and cancels the one before. To use Google:

```sh
./nexo setup --google client_secret.json --domains example.com
```

## The first half hour

The site opens on **First steps**:

1. Create the areas of the product, such as `Store` and `Delivery`.
2. Invite three to five people of one squad. Send each their link, or the message for the team.
3. Connect your own agent with the command shown there, and ask it "what was already decided about…".
4. Record together three decisions of the last weeks, and have the right people approve them.

A pilot works when someone finds the reason for a decision without asking in the chat.

## Day to day

| Command                                | What it does                                                     |
| -------------------------------------- | ---------------------------------------------------------------- |
| `./nexo check`                         | Each line is `ok`, `warn` or `fail`, with the next step          |
| `./nexo update`                        | Saves the database, gets the new version, restarts and checks    |
| `./nexo link ana@example.com`          | A new link for someone who is locked out (servers without Google) |
| `./nexo backup`, `./nexo restore FILE` | See [backup.md](backup.md)                                       |
| `./nexo logs`, `./nexo down`           | The last lines of the server; stop it. The data stays            |

## When something fails

| What you see                              | Usual reason                                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| The address does not answer               | The DNS record is missing or new, or a firewall closes port 80 or 443. `docker compose logs caddy` tells |
| `Port 80 is in use`                       | Another web server runs there. Point it at Nexo and use `--https proxy`                              |
| Google says `redirect_uri_mismatch`       | The address in the Google client is not exactly the one in `./nexo setup --url`                       |
| "This link expired or was already used"   | Each link works once. Make another in **Administration → People**, or with `./nexo link`              |
| Search finds words but not similar ideas  | The search model (130 MB) is still downloading, or the server cannot reach `huggingface.co`           |

## For agents

You can do all of this. What only a person can do is small; ask for it all at once, before starting:

1. The address: a name whose DNS they control, or Tailscale, or their proxy.
2. The administrator's e-mail.
3. Optional: the JSON of the Google client, **saved as a file on the machine**.

Then:

- Work on the machine that will host it, in a clone of this repository. Confirm with the person that this is the
  right machine before starting anything on it.
- Run `./nexo setup` with the options. Do not edit what it wrote in `.env`, print
  the file, or ask for a secret in the chat. The only settings to add by hand are those of
  [Google Chat](google-setup.md) and `DEFAULT_ROLE`, `HTTP_PORT` and `HTTPS_PORT`; then run `./nexo up`.
- Read each `fail` line, do its `Next`, and run `./nexo check` until its exit code is 0.
- If the DNS record or a firewall is not yours to change, say exactly which record or port is needed, and stop.
- Hand over only when `./nexo check` passes. Give the person the link of the first administrator and do not open
  it: it works once, and whoever opens it becomes the administrator.
- Do not use `docker-compose.try.yml` for a team: anyone who opens it signs in as anyone.
- `restore` and `docker compose down -v` erase data. Ask first.
