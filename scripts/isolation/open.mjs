// A copy of the live structure in this process's memory. No network, no file on disk, no live data.
// structure.sql is what production had after migration 127. The migrations after it are run on top, in order.
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const migrations = path.join(here, "../../supabase/migrations")
export const migration = (name) => fs.readFileSync(path.join(migrations, name), "utf8")

/** The migration files after 127 in the order they are run, up to `last`. */
export function filesUpTo(last) {
  return fs
    .readdirSync(migrations)
    .filter((f) => /^\d{3}_/.test(f) && !/(_down|_preapply_test)\.sql$/.test(f))
    .filter((f) => Number(f.slice(0, 3)) >= 128 && Number(f.slice(0, 3)) <= last)
    .sort()
}

/** The database engine: this project's own copy, or one in the folder named with --engine=/a/folder. */
async function engine() {
  const named = process.argv.find((a) => a.startsWith("--engine="))?.slice("--engine=".length)
  const roots = [here, named].filter(Boolean)
  for (const root of roots) {
    try {
      const find = createRequire(path.join(root, "x.js"))
      const load = async (name) => import(pathToFileURL(find.resolve(name)).href)
      const pick = (m, key) => m[key] ?? m.default?.[key]
      return {
        PGlite: pick(await load("@electric-sql/pglite"), "PGlite"),
        uuid_ossp: pick(await load("@electric-sql/pglite/contrib/uuid_ossp"), "uuid_ossp"),
        pgcrypto: pick(await load("@electric-sql/pglite/contrib/pgcrypto"), "pgcrypto"),
      }
    } catch (e) {
      if (e?.code !== "MODULE_NOT_FOUND") throw e
    }
  }
  throw new Error("No database engine. Run: pnpm add -D @electric-sql/pglite@0.6.4, or name a folder that has it with --engine=/a/folder.")
}

/** What the platform adds around the public tables, as far as the rules look at it. */
const PLATFORM = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA extensions; CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb, raw_app_meta_data jsonb);
CREATE TYPE auth.factor_type AS ENUM ('totp', 'webauthn', 'phone');
CREATE TYPE auth.factor_status AS ENUM ('unverified', 'verified');
CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  friendly_name text, factor_type auth.factor_type NOT NULL, status auth.factor_status NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE INDEX mfa_factors_user_id_idx ON auth.mfa_factors(user_id);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt() ->> 'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT auth.jwt() ->> 'role' $$;
GRANT USAGE ON SCHEMA auth, extensions, public TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;`

/** File storage as production has it: one public bucket for photos and logos. Staging may have none. */
const STORAGE = `
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
CREATE TABLE storage.buckets(id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, owner uuid, metadata jsonb, UNIQUE (bucket_id, name));
ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT ALL ON storage.objects, storage.buckets TO anon, authenticated, service_role;
INSERT INTO storage.buckets(id, name, public) VALUES ('avatars', 'avatars', true);
CREATE POLICY "Avatar images are publicly accessible" ON storage.objects FOR SELECT TO public USING (bucket_id = 'avatars');
CREATE POLICY "People upload to their own folder" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'avatars' AND split_part(name, '/', 1) = auth.uid()::text);
CREATE POLICY "People replace their own files" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'avatars' AND split_part(name, '/', 1) = auth.uid()::text);`

export async function open({ upTo = 131, storage = true } = {}) {
  const { PGlite, uuid_ossp, pgcrypto } = await engine()
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(PLATFORM + (storage ? STORAGE : ""))
  const out = await db.exec(fs.readFileSync(path.join(here, "structure.sql"), "utf8"))
  if (out.at(-1).rows[0].tables_expect_59 !== 59) throw new Error("The structure did not load.")
  for (const f of filesUpTo(upTo)) await db.exec(migration(f))
  return db
}
