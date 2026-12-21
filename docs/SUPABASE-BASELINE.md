# Baselining a database that was built from raw SQL

`prisma/migrations/` is the only source of truth for the schema. If a database
was created some other way — a SQL dump pasted into the Supabase SQL editor, a
tool that shipped its own `supabase/migrations/` folder, a restored backup — then
`prisma migrate deploy` will try to replay migrations whose tables already exist
and stop with `ERROR: relation "User" already exists`.

Do not work around that by editing the migrations. Baseline the database instead.

## 1. Look at what is actually there

```bash
psql "$DIRECT_URL" -c '\dt public.*'          # tables
psql "$DIRECT_URL" -c 'SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at;'
```

Three cases:

| What you see | Meaning | Action |
| --- | --- | --- |
| `_prisma_migrations` has all rows, `rolled_back_at` empty | already migrated by Prisma | nothing to do |
| `_prisma_migrations` missing or empty, tables exist | built from raw SQL | baseline (step 2) |
| tables missing | empty database | `npx prisma migrate deploy` |

## 2. Baseline

Mark each migration as applied without running it. Order matters only for
readability; Prisma records them by name.

```bash
for m in prisma/migrations/*/; do
  npx prisma migrate resolve --applied "$(basename "$m")"
done
npx prisma migrate deploy      # now a no-op, and the schema is under Prisma's control
npx prisma migrate status      # must print "Database schema is up to date!"
```

`resolve --applied` writes a row to `_prisma_migrations`. It does **not** touch
your data or your tables.

## 3. Prove the schema matches

```bash
npx prisma migrate diff \
  --from-url "$DIRECT_URL" \
  --to-schema-datamodel prisma/schema.prisma \
  --script
```

The output must be empty. Any statement in it is real drift: read it, decide
whether the database or the schema is right, and fix that one — never both.

## 4. What "undoing" a raw-SQL setup means

Removing the stray SQL files from the repository changes nothing in the database.
If those files were already applied, the tables exist and the DDL is equivalent
to the Prisma migrations, so baselining is all that is needed: the schema keeps
working, and from then on every change goes through `prisma migrate`.

Never run `prisma db push` against a database that holds real accounts. It
rewrites the schema to match the file and can drop columns it does not recognise.
