#!/bin/bash
# Läuft einmal beim ersten Start der Datenbank: Passwörter für die Dienste.
set -e
psql -v ON_ERROR_STOP=1 -v pw="$POSTGRES_PASSWORD" --no-password --no-psqlrc -U supabase_admin -d postgres <<'SQL'
ALTER USER authenticator WITH PASSWORD :'pw';
ALTER USER supabase_auth_admin WITH PASSWORD :'pw';
ALTER USER supabase_storage_admin WITH PASSWORD :'pw';
SQL
