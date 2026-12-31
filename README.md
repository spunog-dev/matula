![Matula: Akten, Fristen und Post. Auf dem eigenen Server.](docs/bilder/titel.png)

# Matula

Matula ist eine Kanzleisoftware für Einzelanwälte und kleine Kanzleien. Sie läuft auf einem eigenen Server und wird im Browser bedient. Akten und Dokumente bleiben im Haus.

*Matula is a self-hosted practice management system for small German law firms. Interface and documentation are in German.*

## Funktionen

### Suche in allen Dokumenten

Matula durchsucht PDF, Word, E-Mails und gescannte Seiten im Volltext. Die Farbe der Fundstelle zeigt, ob das Schriftstück vom Gericht, von der Gegenseite, vom Mandanten oder aus der eigenen Kanzlei stammt.

![Suchergebnisse mit farbig markierten Fundstellen](docs/bilder/suche.png)

### Eingänge der passenden Akte zuordnen

Zu jedem Eingang schlägt Matula eine Akte vor und nennt den Grund, zum Beispiel das gerichtliche Aktenzeichen. Abgelegt wird erst nach Bestätigung.

![Liste der Eingänge und vorgeschlagene Akte](docs/bilder/eingang.png)

### Weitere Funktionen

- **Akten:** Beteiligte, Verlauf, Notizen, Kollisionsprüfung beim Anlegen, Ablage mit Aufbewahrungsfrist
- **Fristen:** Berechnung mit Vorfrist, Wochenenden und Feiertagen in Baden-Württemberg, protokollierte Änderungen
- **Dokumente:** Ansicht im Browser, auch für Word-Dateien
- **Briefe:** Schreiben im Browser, Ablage als Word-Datei
- **Geld:** Aktenkonto, offene Forderungen, Fremdgeld

## Installation

Benötigt wird ein Linux-Server mit Docker.

```bash
git clone https://github.com/spunog-dev/matula.git
cd matula
./start.sh
```

Danach <http://localhost:8030> im Browser öffnen und das erste Konto anlegen. Voraussetzungen und Einstellungen stehen in der [Installationsanleitung](docs/installation.md).

## Stand

Matula ist in Entwicklung. Noch nicht enthalten sind:

- Abruf von beA und E-Mail-Postfächern
- Rechnungsstellung
- Feiertage anderer Bundesländer

Die Fristberechnung ersetzt keine eigene Fristenkontrolle.

## Dokumentation

- [Installation](docs/installation.md)
- [Betrieb und Sicherung](docs/betrieb.md)
- [Aufbau und Entwicklung](docs/entwicklung.md)

## Mitwirken

Fehler und Vorschläge bitte als [Issue](https://github.com/spunog-dev/matula/issues) melden. Bitte keine echten Mandantendaten anhängen, auch nicht in Bildschirmfotos.

## Lizenz

[GNU Affero General Public License v3.0](LICENSE)

---

<sub>Alle Namen, Akten und Schriftstücke auf den Bildern sind erfunden.</sub>
