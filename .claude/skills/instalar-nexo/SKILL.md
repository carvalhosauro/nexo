---
name: instalar-nexo
description: Installs, checks, updates or repairs a Nexo server for a team on this machine. Use when someone asks to install, deploy, host, set up, update, back up or fix Nexo (this repository), in any language.
---

Read `docs/install.md`, above all "For agents", and follow it. In short:

1. If the server exists, start with `./nexo check` and fix each `fail` by its `Next`.
2. To install, first ask in one message for what is missing: the address (domain, Tailscale or proxy), the
   administrator's e-mail and, if they want Google sign-in, the path of the client's JSON file.
3. Run `./nexo setup …`, then `./nexo check` until it exits with 0.
4. Hand over the administrator's link without opening it, and point to "The first half hour".

Never print `.env`, ask for secrets in the chat, or run `restore` or `down -v` without a clear yes.
