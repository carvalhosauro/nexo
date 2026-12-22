# Backup

Everything is in the Postgres database. The search model is downloaded again if it is missing.

**Save** (run it every day, and keep the files on another machine):

```sh
docker compose exec -T db pg_dump -U decisions -Fc decisions > decisions-$(date +%F).dump
```

**Restore.** This erases what the server has now and puts the backup in its place:

```sh
docker compose stop app
docker compose exec -T db dropdb -U decisions --force decisions
docker compose exec -T db createdb -U decisions decisions
docker compose exec -T db pg_restore -U decisions -d decisions --exit-on-error < decisions-2026-01-31.dump
docker compose start app
```

Restore into a spare machine now and then: a backup nobody has restored is a guess.

The backup holds names, e-mails and every decision, including the sign-in sessions as hashes. Treat it as
you treat the server.

**Administração → Exportar tudo** is for reading and for leaving, not for backup: it cannot be restored.
