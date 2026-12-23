# Backup

Everything is in the Postgres database. The server saves it by itself once a day in `./backups`, and keeps the
last 14 days. `./nexo check` warns when the last copy is older than two days.

**Copy them elsewhere.** A backup on the same disk does not survive the disk. For example, every night from
another machine:

```sh
rsync -a server:nexo/backups/ nexo-backups/
```

**Save now**, before something risky: `./nexo backup`. These files stay until you delete them.

**Restore.** This puts the file in the place of everything the server has. It first saves what is there. Sign-ins and links also go back to
how they were in the file:

```sh
./nexo restore backups/daily-2026-01-31.dump --yes
```

To move to another machine, run `./nexo setup` there, copy the file and restore it. Restore into a spare machine
now and then: a backup nobody has restored is a guess.

The backup holds names, e-mails and every decision, including the sign-in sessions as hashes. Treat it as
you treat the server.

**Administration → Export everything** is for reading and for leaving, not for backup: it cannot be restored.
