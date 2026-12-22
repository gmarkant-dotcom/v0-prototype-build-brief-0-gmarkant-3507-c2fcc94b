# Staging setup for the scenario tool

Owner steps, in order. Nothing here was run by the tool's author: no staging project exists yet.
There are no secrets in this file. Every value in angle brackets (`<like-this>`) is yours to fill in.

**Why a schema dump and not the migrations.** The migration files cannot rebuild the live schema:
migrations 001 to 038 live in `scripts/`, several live policies (the five `projects` policies among
them) were created outside the repository, and some tables (`payment_milestones`, `msa_agreements`,
`rfp_magic_tokens`, `partnership_profile_context`) have no `CREATE TABLE` anywhere
(`LIGAMENT_CONTEXT.md`, "Row level security: the snapshot is authoritative"). Staging therefore
starts from a **schema-only dump of production**: structure, functions, triggers, policies and
grants, with **no rows**.

**What a dump of the public schema does not carry.** Steps 4 and 6 exist because of these:

| Missing from a schema dump | Why it matters here | Step |
|---|---|---|
| The sign-up trigger on `auth.users` (calls `public.handle_new_user()`) | Without it a new account gets no profile and no organization, and every route refuses it | 4, 6 |
| Storage buckets (rows in `storage.buckets`) and the policies on `storage.objects` | Avatar and logo uploads (`avatars` bucket) fail | 4, 6 |
| Auth settings: site URL, redirect URLs, email templates, password rules, token lifetime | Sign-in links point at the wrong site | 6 |
| Scheduled jobs (`cron.job` rows), Vault secrets, Edge Functions | Not used by the scenario; listed so nobody assumes they came across | 7 |
| All data | Intended: staging holds only what the scenario creates | |

**What a dump DOES carry that is dangerous.** Database webhooks made in the Supabase dashboard are
triggers that call `supabase_functions.http_request(...)` with the **production URL and the
production `x-webhook-secret` written into the trigger**. The new-signup webhook that calls
`/api/admin/notify-new-user` is one. Restored as is, every test sign-up on staging would call
production. Step 7 removes them. Treat the dump file as a secret and delete it when done.

---

## 1. Create the staging Supabase project

1. In the Supabase dashboard, create a new project in the same organization, for example
   `ligament-staging`, in the same region as production, on the same Postgres major version.
2. Write down its **project ref** (the `xxxxxxxxxxxxxxxxxxxx` in `https://xxxxxxxxxxxxxxxxxxxx.supabase.co`).
   It must not be `jtoyptxaqjcwquuhdewr`, which is production and which the tool refuses.
3. From **Project Settings, API**, keep the staging anon key and service role key for step 11.
   These are new keys. Never copy a key from `.env.local` or from Vercel's production settings.

## 2. Install the tools on your machine

```bash
brew install supabase/tap/supabase   # Supabase command line interface (CLI)
brew install libpq && brew link --force libpq   # psql and pg_dump
supabase --version && psql --version
```

`supabase db dump` runs `pg_dump` inside Docker, so Docker Desktop must be running.

## 3. Take the schema-only dump of production

Use production's **direct connection string** (Project Settings, Database, Connection string,
"Session pooler" or "Direct"). Paste it only into your own terminal.

```bash
mkdir -p ~/ligament-staging && cd ~/ligament-staging
read -s PROD_DB_URL   # paste the production connection string, then press Enter
supabase db dump --db-url "$PROD_DB_URL" --role-only -f roles.sql
supabase db dump --db-url "$PROD_DB_URL" -f schema.sql
unset PROD_DB_URL
grep -c "CREATE POLICY" schema.sql
```

`supabase db dump` is schema-only by default and leaves out the schemas Supabase manages (`auth`,
`storage` and others), which is why step 4 reads those parts separately.

## 4. Read what the dump leaves out, from production

In the **production** SQL Editor, run each query and save the output to a file in
`~/ligament-staging`.

**4a. The sign-up trigger on `auth.users`** (save as `auth-triggers.sql`):

```sql
SELECT pg_get_triggerdef(t.oid) || ';' AS ddl
FROM pg_trigger t
WHERE t.tgrelid = 'auth.users'::regclass
  AND NOT t.tgisinternal;
```

**4b. Storage buckets** (note the values; step 6 recreates them):

```sql
SELECT id, name, public, file_size_limit, allowed_mime_types FROM storage.buckets ORDER BY id;
```

**4c. Storage policies** (save as `storage-policies.sql`):

```sql
SELECT format(
  'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
  policyname, schemaname, tablename, permissive, cmd, array_to_string(roles, ', '),
  CASE WHEN qual IS NOT NULL THEN ' USING (' || qual || ')' ELSE '' END,
  CASE WHEN with_check IS NOT NULL THEN ' WITH CHECK (' || with_check || ')' ELSE '' END
) AS ddl
FROM pg_policies
WHERE schemaname = 'storage'
ORDER BY tablename, policyname;
```

**4d. A fingerprint of the public schema's policies and triggers**, to compare in step 9:

```sql
SELECT
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS public_policies,
  (SELECT md5(string_agg(tablename || '.' || policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' ORDER BY tablename, policyname))
     FROM pg_policies WHERE schemaname = 'public') AS policy_fingerprint,
  (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT t.tgisinternal) AS public_triggers;
```

## 5. Restore into staging

Use the **staging** connection string.

```bash
cd ~/ligament-staging
read -s STAGING_DB_URL   # paste the STAGING connection string
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -c "select current_database(), inet_server_addr();"
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=0 -f roles.sql
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f schema.sql
```

Check the first command's output names the staging host before running the other two. Errors from
`roles.sql` about roles that already exist are expected (Supabase creates them). `schema.sql` must
finish with no error; if it stops, read the message, fix the cause and run it again (the single
transaction means a failed run leaves nothing behind).

## 6. Recreate the sign-up trigger, storage and auth settings on staging

```bash
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f auth-triggers.sql
```

For each bucket from 4b, in the staging SQL Editor (the `avatars` bucket is public):

```sql
INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;
```

```bash
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f storage-policies.sql
```

In the staging dashboard, **Authentication, URL Configuration**: set Site URL to
`http://localhost:3100` and add your staging preview URL (step 8) to the redirect URLs. Leave the
built-in email sender on: the tool creates accounts already confirmed, so no confirmation email is
sent, and any auth email (for example a password reset) can only reach a test address.

Check the trigger works:

```sql
SELECT tgname FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal;
```

## 7. Remove anything on staging that calls out

In the **staging** SQL Editor:

```sql
-- Database webhooks and any other trigger that makes an HTTP call.
SELECT event_object_schema, event_object_table, trigger_name, action_statement
FROM information_schema.triggers
WHERE action_statement ILIKE '%http_request%'
   OR action_statement ILIKE '%net.http%';
```

For every row returned, drop it (fill in the names from the output):

```sql
DROP TRIGGER IF EXISTS <trigger_name> ON <event_object_schema>.<event_object_table>;
```

Run the SELECT again: it must return no rows. Then confirm there are no scheduled jobs:

```sql
SELECT jobid, schedule, command FROM cron.job;   -- an error saying cron does not exist is fine
```

Then delete the dump files, which hold production's webhook secret:

```bash
cd ~ && rm -rf ~/ligament-staging && unset STAGING_DB_URL
```

## 8. (Optional) Point a Vercel preview at staging

Only if you want the tool or the browser pass to run against a deployed preview instead of
`pnpm scenario:serve` on your machine. Locally is simpler and safer, because only the local server
can capture email.

**A preview gets every Preview-scoped variable unless the branch overrides it.** So override every
key on one branch only. Use a branch name nobody else uses, for example `scenario-staging`:

```bash
vercel env ls preview    # see which variables Preview carries today
for NAME in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY \
            BLOB_READ_WRITE_TOKEN NEXT_PUBLIC_SITE_URL; do
  vercel env add "$NAME" preview scenario-staging   # paste the STAGING value when asked
done
# No email can leave this preview: a placeholder Resend key is refused by Resend.
printf 're_disabled_for_staging' | vercel env add RESEND_API_KEY preview scenario-staging
# No AI spend unless you give it a separate staging key:
printf 'sk-ant-disabled-for-staging' | vercel env add ANTHROPIC_API_KEY preview scenario-staging
printf 'true' | vercel env add COLLEAGUE_INVITATIONS preview scenario-staging
```

Also override, with new staging-only values or placeholders, anything else `vercel env ls preview`
lists: `WEBHOOK_SECRET`, `GRANT_ACCESS_SECRET`, `TOKEN_ENCRYPTION_KEY`, `GOOGLE_EMAIL_CLIENT_ID`,
`GOOGLE_EMAIL_CLIENT_SECRET`, `NEXT_PUBLIC_SENTRY_DSN`. Never set `BROADCAST_CUES_PARTNERSHIP` on
a preview (`lib/feature-flags.ts:28-30`).

`NEXT_PUBLIC_*` values are built into the page, so push a commit to `scenario-staging` after
changing them. Deploy by `git push` only. Then, in `.env.scenario`:

```bash
SCENARIO_APP_URL=https://<the-preview-url>
SCENARIO_REMOTE_EMAIL_DISABLED=yes       # only after the RESEND_API_KEY override above
SCENARIO_VERCEL_BYPASS_SECRET=<secret>   # if Deployment Protection is on: Settings, Deployment Protection, Protection Bypass for Automation
```

## 9. Verify the staging schema

Run the 4d fingerprint query on **staging** and compare it with production's: the counts and the
fingerprint must be equal. Then read the real delete rules (they decide what `pnpm scenario:clean`
can remove, and `docs/data-flow-map.md` lists what the files say):

```sql
SELECT c.conrelid::regclass AS child_table, a.attname AS column_name,
       c.confrelid::regclass AS parent_table,
       CASE c.confdeltype WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT' WHEN 'c' THEN 'CASCADE'
                          WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END AS on_delete
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
WHERE c.contype = 'f'
  AND c.confrelid IN ('public.projects'::regclass, 'public.organizations'::regclass,
                      'public.partnerships'::regclass, 'public.profiles'::regclass)
ORDER BY parent_table, child_table, column_name;

-- Triggers that run on DELETE (any of them could refuse one):
SELECT tgrelid::regclass AS table_name, tgname, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE NOT tgisinternal AND (tgtype & 8) <> 0
ORDER BY 1, 2;
```

## 10. (Optional) A staging Vercel Blob store

Needed only for the document upload step; without it, the document checks report NOT RUN. In
Vercel, **Storage, Create, Blob**, make a **private** store named for example
`ligament-staging-blob`, not connected to the production environment. Copy its read-write token.
Its store id is the part of the token after `vercel_blob_rw_` and before the next `_`.

## 11. Configure and run the tool

```bash
cd <your clean worktree of the repository>   # no .env.local in it: scenario:serve refuses otherwise
cp .env.scenario.example .env.scenario
# edit .env.scenario: staging URL and keys (step 1), SCENARIO_STAGING_REFS=<staging ref>,
# SCENARIO_TEST_EMAIL_BASE and SCENARIO_EMAIL_ALLOW for an inbox you own,
# and the Blob token and store id (step 10) if you made one.
pnpm install
pnpm exec playwright install chromium
pnpm scenario:test                         # offline tests of the safety gate and email capture
pnpm scenario:serve                        # terminal 1: the app, against staging
pnpm scenario:smoke                        # terminal 2
```

See `docs/scenario-tool.md` for the commands.

## 12. Keep the keys separate

- Staging keys live only in `.env.scenario` (git-ignored by `.env*`) and in the `scenario-staging`
  branch overrides on Vercel.
- Production keys never go into `.env.scenario`. The tool reads the key's own project claim and
  refuses a production key even next to a staging URL.
- Rotate the staging service role key if `.env.scenario` is ever shared.
