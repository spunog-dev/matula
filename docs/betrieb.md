# Betrieb und Sicherung

## Zugriff und Verschlüsselung

Matula spricht selbst nur HTTP. Für den Zugriff von anderen Rechnern gehört ein Proxy mit HTTPS oder ein VPN davor.

## Datenabfluss

Akten und Dokumente verlassen den Server nicht. Der Browser lädt die Schrift Geist von Google Fonts. Wer das vermeiden will, entfernt die drei Zeilen in `web/index.html` und baut die Anwendung neu.

## Sicherung

Zu sichern sind:

- die Datenbank: `docker compose exec -T db pg_dump -U postgres postgres > matula.sql`
- der Docker-Datenträger `akten` mit den Dokumenten
- die Datei `.env` mit Passwörtern und Schlüsseln

Die Sicherung enthält Mandantendaten und Zugangsdaten und gehört verschlüsselt.
