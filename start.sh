#!/usr/bin/env bash
# Richtet alles ein und startet es. Ein zweiter Aufruf startet nur, Daten bleiben unangetastet.
#   ./start.sh
# Das erste Konto entsteht im Browser, jedes weitere so:
#   ./start.sh konto name@kanzlei.de "Vor- und Nachname" KÜRZEL
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  umask 077
  geheim=$(openssl rand -hex 32)
  b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  schluessel() {
    local k
    k="$(printf '{"alg":"HS256","typ":"JWT"}' | b64).$(printf '{"role":"%s","iss":"supabase","iat":%d,"exp":%d}' "$1" "$(date +%s)" "$(($(date +%s) + 315360000))" | b64)"
    printf '%s.%s' "$k" "$(printf '%s' "$k" | openssl dgst -sha256 -hmac "$geheim" -binary | b64)"
  }
  port=${PORT:-8030}
  cat > .env <<ENDE
# Geheim. Gehört nicht in die Versionsverwaltung.
ADRESSE=${ADRESSE:-127.0.0.1}
PORT=$port
URL=${URL:-http://localhost:$port}
DB_PASSWORT=$(openssl rand -hex 24)
JWT_GEHEIM=$geheim
ANON=$(schluessel anon)
SERVICE=$(schluessel service_role)
ENDE
fi
set -a; . ./.env; set +a
sql() { docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U postgres "$@"; }

if [[ "${1:-}" == konto ]]; then
  [[ $# -eq 4 ]] || { echo 'Aufruf: ./start.sh konto E-MAIL "NAME" KÜRZEL' >&2; exit 1; }
  read -rsp "Passwort für $2 (mindestens 12 Zeichen): " passwort; echo
  [[ ${#passwort} -ge 12 ]] || { echo "Zu kurz." >&2; exit 1; }
  json() { printf '%s' "$1" | sed 's/[\\"]/\\&/g'; }
  printf '{"email":"%s","password":"%s","email_confirm":true}' "$(json "$2")" "$(json "$passwort")" |
    curl -fsS -X POST "http://$ADRESSE:$PORT/auth/v1/admin/users" -H "Authorization: Bearer $SERVICE" -H 'Content-Type: application/json' -d @- > /dev/null
  sql -v mail="$2" -v name="$3" -v kuerzel="$4" <<'SQL'
INSERT INTO kanzlei.mitarbeiter (kuerzel, name, rolle, email, auth_user_id)
SELECT :'kuerzel', :'name', 'admin', :'mail', id FROM auth.users WHERE email = lower(:'mail');
SQL
  echo "Konto angelegt. Anmelden unter $URL"
  exit
fi

docker compose up -d --build
echo "Warte auf Anmeldung und Speicher ..."
for i in $(seq 60); do
  [[ $(sql -tAc "SELECT to_regclass('auth.identities') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'storage' AND table_name = 'buckets' AND column_name = 'public')" 2>/dev/null) == t ]] && break
  [[ $i -lt 60 ]] || { echo "Die Dienste wurden nicht bereit: docker compose logs" >&2; exit 1; }
  sleep 2
done
if [[ $(sql -tAc "SELECT to_regnamespace('kanzlei') IS NULL") == t ]]; then
  # In einem Zug: scheitert etwas, bleibt nichts Halbes zurück.
  cat datenbank/[1-4]_*.sql | sql --single-transaction > /dev/null
  docker compose restart rest > /dev/null 2>&1
fi
offen=
for i in $(seq 30); do
  offen=$(curl -fs "http://$ADRESSE:$PORT/rest/v1/rpc/einrichtung_offen") && break
  sleep 1
done
case $offen in
  true) echo "Fertig. Im Browser öffnen und das erste Konto anlegen: $URL" ;;
  false) echo "Läuft unter $URL" ;;
  *) echo "Die Anwendung antwortet nicht: docker compose logs" >&2; exit 1 ;;
esac
