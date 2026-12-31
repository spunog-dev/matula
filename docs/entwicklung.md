# Aufbau und Entwicklung

```mermaid
flowchart LR
  B[Browser] --> C[Caddy]
  C --> O[Oberfläche]
  C --> A[Anmeldung]
  C --> R[Schnittstelle]
  C --> S[Dateispeicher]
  A --> D[(PostgreSQL)]
  R --> D
  S --> D
  T[Textleser] --> R
  T --> S
```

| Ordner | Inhalt |
| --- | --- |
| `web/` | Oberfläche mit React und TypeScript, ausgeliefert von Caddy |
| `datenbank/` | PostgreSQL-Schema mit Zugriffsregeln je Zeile |
| `textleser/` | Texterkennung mit Tesseract, PDF-Ansicht von Word-Dateien mit LibreOffice |

Anmeldung, Schnittstelle und Dateispeicher sind Bausteine von [Supabase](https://github.com/supabase/supabase) und laufen im selben Stapel mit.

## Oberfläche lokal starten

```bash
cd web
cp .env.beispiel .env.local   # ANON-Schlüssel aus ../.env eintragen
npm ci
npm run dev
```

## Prüfungen

Alle drei laufen bei jedem Push auch auf GitHub.

| Prüfung | Befehl in `web/` |
| --- | --- |
| Typen und Bau | `npm run build` |
| Fristberechnung | `node src/neu/logik.pruefen.mjs` |
| Textleser | `docker build ../textleser` |
