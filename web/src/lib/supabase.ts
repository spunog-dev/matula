import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonSchluessel = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonSchluessel) {
  throw new Error(
    'VITE_SUPABASE_URL und VITE_SUPABASE_ANON_KEY fehlen. ' +
      '.env.beispiel nach .env.local kopieren und ausfuellen.',
  )
}

/**
 * Die Kanzleidaten liegen im Schema `kanzlei`, nicht in `public`. PostgREST
 * muss es kennen (PGRST_DB_SCHEMAS in docker-compose.yml) und der
 * Client muss es ansprechen.
 *
 * Der anon-Schluessel steht im Browser und ist nicht geheim. Was ihn
 * harmlos macht, ist datenbank/1_schema.sql: anon hat auf dem Schema
 * kanzlei nicht einmal USAGE. Erst die Anmeldung schaltet die Rolle
 * `authenticated` frei, und erst ein aktiver Mitarbeiterdatensatz laesst
 * Row Level Security Zeilen durch.
 */
export const supabase = createClient(url, anonSchluessel, {
  db: { schema: 'kanzlei' },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
})

export const BUCKET = 'akten'
