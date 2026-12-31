# Installation

## Voraussetzungen

- Linux mit Docker und Docker Compose
- `openssl` und `curl`
- 4 GB Arbeitsspeicher und 10 GB freier Speicherplatz, zuzüglich der eigenen Dokumente

## Einrichten

```bash
git clone https://github.com/spunog-dev/matula.git
cd matula
./start.sh
```

Der erste Start baut die Anwendung und dauert einige Minuten. `start.sh` erzeugt dabei Passwörter und Schlüssel und legt sie in `.env` ab. Ein weiterer Aufruf startet nur, vorhandene Daten bleiben unverändert.

## Erstes Konto anlegen

Beim ersten Aufruf im Browser erscheint die Einrichtung. Dort werden Name, Kürzel, E-Mail-Adresse und Passwort festgelegt. Dieses Konto verwaltet die Kanzlei. Sobald es besteht, ist die Einrichtung dauerhaft gesperrt.

Bis dahin kann jeder, der die Adresse erreicht, das erste Konto anlegen. Die Einrichtung gehört deshalb erledigt, bevor der Server von außen erreichbar ist.

## Weitere Konten

```bash
./start.sh konto anna@kanzlei.example "Anna Beispiel" AB
```

Die Angaben sind E-Mail-Adresse, Name und Kürzel. Das Passwort wird abgefragt und muss mindestens 12 Zeichen haben.

## Einstellungen

Die Werte lassen sich vor dem ersten Start setzen:

```bash
ADRESSE=0.0.0.0 URL=https://kanzlei.example ./start.sh
```

| Variable | Vorgabe | Bedeutung |
| --- | --- | --- |
| `ADRESSE` | `127.0.0.1` | Netzwerkadresse, auf der die Anwendung erreichbar ist |
| `PORT` | `8030` | Port der Anwendung |
| `URL` | `http://localhost:8030` | Adresse, unter der die Browser sie aufrufen |

Vor dem Zugriff von anderen Rechnern bitte [Betrieb und Sicherung](betrieb.md) lesen.
