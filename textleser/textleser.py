"""Liest den Text aller Dokumente und legt ihn in kanzlei.dokument_text ab.
Von Word-Dateien entsteht außerdem ein PDF zum Ansehen (vorschau/<id>.pdf).

Läuft dauerhaft im Stapel: erst die PDFs, dann alles, was Text enthält,
danach die Texterkennung für Scans. Neue Dateien kommen nach wenigen
Sekunden an die Reihe. Es verlässt nichts den Server.

Selbsttest: python textleser.py --pruefen
"""
import email, email.policy, html, io, json, os, re, subprocess, sys, tempfile, time, zipfile
import urllib.error, urllib.parse, urllib.request

REST = os.environ.get("REST_URL", "http://rest:3000")
SPEICHER = os.environ.get("STORAGE_URL", "http://storage:5000")
SCHLUESSEL = os.environ.get("SERVICE_ROLE_KEY", "")
MAX_BYTES = 100 * 2**20
# shortcut: ab Seite 60 wird ein Scan nicht mehr erkannt; hochsetzen, wenn lange Scans durchsuchbar sein sollen.
OCR_SEITEN = 60
# Was die Oberfläche als PDF zeigt, siehe WORD in Vorschau.tsx.
WORD = ("docx", "docm", "dotx", "doc", "rtf", "odt")
BILD = {"png", "jpg", "jpeg", "tif", "tiff", "bmp"}


class DateiFehlt(Exception):
    pass


def lauf(*befehl, eingabe=None, frist=120):
    p = subprocess.run(befehl, input=eingabe, capture_output=True, timeout=frist)
    if p.returncode:
        raise RuntimeError(f"{befehl[0]}: {p.stderr.decode('utf-8', 'replace')[-300:]}")
    return p.stdout.decode("utf-8", "replace")


def ohne_marken(s):
    s = re.sub(r"(?is)<(script|style)\b.*?</\1>|<!--.*?-->", " ", s)
    s = re.sub(r"(?i)<br\b[^>]*>|</(p|div|tr|li|h\d)>", "\n", s)
    return html.unescape(re.sub(r"<[^>]*>", " ", s))


def zeichen(b):
    if b[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return b.decode("utf-16", "replace")
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp1252", "replace")


def aus_zip(b, muster):
    aus = []
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        for i in z.infolist():
            if re.fullmatch(muster, i.filename) and i.file_size < MAX_BYTES:
                aus.append(ohne_marken(re.sub(r"</(w:p|text:p|a:p|si)>|<w:br/>|<w:tab/>", "\n", z.read(i).decode("utf-8", "replace"))))
    return "\n".join(aus)


def aus_mail(b, tiefe):
    m = email.message_from_bytes(b, policy=email.policy.default)
    aus = [f"{k}: {m[k]}" for k in ("From", "To", "Cc", "Subject", "Date") if m[k]]
    koerper = m.get_body(("plain", "html"))
    if koerper:
        t = koerper.get_content()
        aus.append(ohne_marken(t) if koerper.get_content_subtype() == "html" else t)
    for a in m.iter_attachments():
        name = a.get_filename() or ""
        aus.append(f"Anhang: {name}")
        # shortcut: gescannte Anhänge in E-Mails werden nicht erkannt, nur ihre Namen; nachrüsten, wenn sie gebraucht werden.
        inhalt = a.get_payload(decode=True)
        if inhalt and tiefe < 2:
            try:
                aus.append(lies(name.rsplit(".", 1)[-1].lower(), inhalt, tiefe + 1)[0])
            except Exception:  # ein kaputter Anhang darf die Mail nicht unlesbar machen
                pass
    return "\n".join(aus)


def lies(endung, b, tiefe=0):
    """(Text, Stand)"""
    if b[:5] == b"%PDF-" or endung == "pdf":
        with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
            f.write(b); f.flush()
            t = lauf("pdftotext", "-enc", "UTF-8", f.name, "-")
        seiten = max(t.count("\f"), 1)
        return t, "gelesen" if len(re.sub(r"\s", "", t)) / seiten >= 25 else "ocr_offen"
    if endung in BILD:
        return "", "ocr_offen"
    if endung in ("docx", "docm", "dotx"):
        t = aus_zip(b, r"word/(document|header\d*|footer\d*|footnotes)\.xml")
    elif endung in ("xlsx", "xlsm"):
        t = aus_zip(b, r"xl/(sharedStrings|worksheets/[^/]+)\.xml")
    elif endung == "pptx":
        t = aus_zip(b, r"ppt/slides/[^/]+\.xml")
    elif endung in ("odt", "ods"):
        t = aus_zip(b, r"content\.xml")
    elif endung == "eml":
        t = aus_mail(b, tiefe)
    elif endung == "doc":
        with tempfile.NamedTemporaryFile(suffix=".doc") as f:
            f.write(b); f.flush()
            t = lauf("antiword", "-m", "UTF-8.txt", "-w", "0", f.name)
    elif endung == "msg":
        # shortcut: grob, alle lesbaren Zeichenketten aus der Outlook-Datei; echtes Lesen, falls mehr als Suchen nötig ist.
        t = "\n".join(x.decode("utf-16-le") for x in re.findall(rb"(?:[\x09\x0a\x0d\x20-\xff]\x00){6,}", b))
    elif endung in ("html", "htm", "xml"):
        t = ohne_marken(zeichen(b))
    elif endung in ("txt", "csv", "md", "log", "ics", "vcf"):
        t = zeichen(b)
    else:
        return "", "ohne_text"
    return t, "gelesen" if t.strip() else "ohne_text"


def erkenne(endung, b):
    """Texterkennung für Scans und Bilder."""
    with tempfile.TemporaryDirectory() as d:
        datei = os.path.join(d, "ein")
        with open(datei, "wb") as f:
            f.write(b)
        if endung in BILD:
            return lauf("tesseract", datei, "-", "-l", "deu", frist=300)
        aus = []
        for n in range(1, OCR_SEITEN + 1):
            bild = os.path.join(d, "seite")
            p = subprocess.run(["pdftoppm", "-r", "200", "-gray", "-png", "-singlefile", "-f", str(n), "-l", str(n), datei, bild], capture_output=True, timeout=120)
            if p.returncode or not os.path.exists(bild + ".png"):
                if n == 1:
                    raise RuntimeError("pdftoppm: " + p.stderr.decode("utf-8", "replace")[-300:])
                break
            aus.append(lauf("tesseract", bild + ".png", "-", "-l", "deu", frist=300))
            os.remove(bild + ".png")
        return "\f".join(aus)


def einrichten_office():
    """Keine Makros, und verknüpfte Bilder werden nicht von fremden Servern geladen."""
    os.makedirs("/tmp/lo/user", exist_ok=True)
    werte = {"DisableMacrosExecution": "true", "BlockUntrustedRefererLinks": "true", "DisableActiveContent": "true"}
    with open("/tmp/lo/user/registrymodifications.xcu", "w") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
                + "".join(f'<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="{k}" oor:op="fuse"><value>{v}</value></prop></item>' for k, v in werte.items()) + "</oor:items>")


def wandle(dateien):
    """{id: (Endung, Inhalt)} -> {id: PDF}. Was LibreOffice nicht schafft, fehlt im Ergebnis."""
    aus = {}
    with tempfile.TemporaryDirectory() as d:
        for id_, (endung, b) in dateien.items():
            with open(f"{d}/{id_}.{endung}", "wb") as f:
                f.write(b)
        try:
            lauf("soffice", "--headless", "--norestore", "-env:UserInstallation=file:///tmp/lo", "--convert-to", "pdf", "--outdir", d,
                 *(f"{d}/{i}.{e}" for i, (e, _) in dateien.items()), frist=60 + 20 * len(dateien))
        except (RuntimeError, subprocess.TimeoutExpired):
            subprocess.run(["pkill", "-9", "soffice"])
        for id_ in dateien:
            if os.path.exists(f"{d}/{id_}.pdf"):
                with open(f"{d}/{id_}.pdf", "rb") as f:
                    aus[id_] = f.read()
    # Eine kaputte Datei reißt den ganzen Schwung mit, dann einzeln.
    if len(dateien) > 1:
        for id_ in dateien.keys() - aus.keys():
            aus.update(wandle({id_: dateien[id_]}))
    return aus


def sende(methode, url, daten=None, **kopf):
    a = urllib.request.Request(url, method=methode, data=daten if daten is None or isinstance(daten, bytes) else json.dumps(daten).encode(),
                               headers={"Authorization": f"Bearer {SCHLUESSEL}", "apikey": SCHLUESSEL, "Content-Type": "application/json", **kopf})
    with urllib.request.urlopen(a, timeout=120) as r:
        return r.read(MAX_BYTES + 1)


def offene(filter_, anzahl):
    return json.loads(sende("GET", f"{REST}/text_offen?select=id,endung,groesse_bytes,storage_schluessel&stand={filter_}&order=laufend.desc,id&limit={anzahl}", **{"Accept-Profile": "kanzlei"}))


def hole(pfad):
    try:
        return sende("GET", f"{SPEICHER}/object/akten/{urllib.parse.quote(pfad)}")
    except urllib.error.HTTPError as e:
        if e.code in (400, 404, 500):
            raise DateiFehlt(f"Die Datei kommt nicht aus dem Speicher ({e.code}).")
        raise


def merke(id_, text, stand, meldung=None):
    # PostgreSQL nimmt keine Nullzeichen; U+E000 und U+E001 rahmen später die Fundstellen.
    text = re.sub(r"[ \t\xa0]+", " ", re.sub("[\x00\ue000\ue001\ud800-\udfff]", "", text))
    text = re.sub(r"\s*\n\s*\n\s*", "\n\n", text).strip()
    # Sehr wortreiche Dateien sprengen den Suchindex, dann genügt der Anfang.
    for laenge in (2_000_000, 100_000, 0):
        try:
            return sende("POST", f"{REST}/dokument_text?on_conflict=dokument_id",
                         {"dokument_id": id_, "text": text[:laenge], "stand": stand, "meldung": meldung, "gelesen_am": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())},
                         **{"Content-Profile": "kanzlei", "Prefer": "resolution=merge-duplicates,return=minimal"})
        except urllib.error.HTTPError as e:
            if e.code not in (400, 413, 500) or not laenge:
                raise
            if laenge == 100_000:
                stand, meldung = "fehler", f"Text nicht speicherbar ({e.code})"


def bearbeite(d, scan):
    try:
        if (d["groesse_bytes"] or 0) > MAX_BYTES:
            return merke(d["id"], "", "ohne_text", "Größer als 100 MB")
        b = hole(d["storage_schluessel"])
        if scan:
            t = erkenne(d["endung"], b)
            merke(d["id"], t, "erkannt" if t.strip() else "ohne_text")
        else:
            merke(d["id"], *lies(d["endung"] or "", b))
    except urllib.error.URLError:
        raise  # Dienst nicht erreichbar oder Anfrage abgelehnt: nicht der Datei anlasten
    except Exception as e:
        merke(d["id"], "", "fehler", f"{type(e).__name__}: {e}"[:500])


def alle_seiten(hol):
    aus = []
    while True:
        teil = hol(len(aus))
        aus += teil
        if len(teil) < 1000:
            return aus


class Ansichten:
    """Hält zu jeder Word-Datei ein PDF bereit und räumt PDFs gelöschter Dateien weg."""

    def __init__(self):
        self.offen, self.gescheitert, self.abgleich, self.neueste = [], set(), 0, ""

    def lade(self, seit=""):
        filter_ = f"&erstellt_am=gt.{urllib.parse.quote(seit)}" if seit else ""
        return alle_seiten(lambda ab: json.loads(sende("GET", f"{REST}/dokument?select=id,endung,groesse_bytes,storage_schluessel,erstellt_am,vorgang_dokument(storage_schluessel)&endung=in.({','.join(WORD + tuple(w.upper() for w in WORD))}){filter_}&order=erstellt_am.desc,id&limit=1000&offset={ab}", **{"Accept-Profile": "kanzlei"})))

    def suche(self):
        voll = time.time() - self.abgleich > 3600
        docs = self.lade("" if voll else self.neueste)
        if voll:
            da = {o["name"][:-4] for o in alle_seiten(lambda ab: json.loads(sende("POST", f"{SPEICHER}/object/list/akten", {"prefix": "vorschau", "limit": 1000, "offset": ab, "sortBy": {"column": "name", "order": "asc"}})))}
            verwaist = sorted(da - {d["id"] for d in docs})
            for n in range(0, len(verwaist), 100):
                sende("DELETE", f"{SPEICHER}/object/akten", {"prefixes": [f"vorschau/{i}.pdf" for i in verwaist[n:n + 100]]})
            self.offen, self.abgleich = [d for d in docs if d["id"] not in da | self.gescheitert], time.time()
        else:
            self.offen = docs + self.offen
        self.neueste = max([self.neueste] + [d["erstellt_am"] for d in docs])

    def schwung(self):
        self.suche()
        # Nach jedem Schwung neu suchen, damit frisch Abgelegtes vor dem Bestand drankommt.
        jetzt, self.offen = self.offen[:20], self.offen[20:]
        dateien = {}
        for d in jetzt:
            # Nach dem Verschieben gilt der Ort an der Akte, sonst der am Dokument.
            for ort in dict.fromkeys([v["storage_schluessel"] for v in d["vorgang_dokument"]] + [d["storage_schluessel"]]):
                if ort and (d["groesse_bytes"] or 0) <= MAX_BYTES:
                    try:
                        dateien[d["id"]] = (d["endung"].lower(), hole(ort))
                        break
                    except DateiFehlt:
                        pass
        fertig = wandle(dateien) if dateien else {}
        for id_, pdf in fertig.items():
            sende("POST", f"{SPEICHER}/object/akten/vorschau/{id_}.pdf", pdf, **{"Content-Type": "application/pdf", "x-upsert": "true"})
        self.gescheitert |= {d["id"] for d in jetzt} - fertig.keys()
        if jetzt:
            print(f"PDF-Ansichten: {len(fertig)} von {len(jetzt)} erzeugt, {len(self.offen)} offen", flush=True)
        return bool(jetzt)


def pruefen():
    def zipdatei(name, inhalt):
        p = io.BytesIO()
        with zipfile.ZipFile(p, "w") as z:
            z.writestr(name, inhalt)
        return p.getvalue()
    docx = zipdatei("word/document.xml", "<w:p><w:t>Klage &amp; Widerklage</w:t></w:p><w:p><w:t>Zeile zwei</w:t></w:p>")
    assert lies("docx", docx) == ("Klage & Widerklage", "gelesen") or "Klage & Widerklage" in lies("docx", docx)[0]
    assert "Größe" in lies("html", "<style>x{}</style><p>Gr&ouml;&szlig;e</p>".encode())[0] and "x{" not in lies("html", b"<style>x{}</style>a")[0]
    assert lies("txt", "Müller".encode("cp1252")) == ("Müller", "gelesen")
    assert lies("p7s", b"\x30\x82")[1] == "ohne_text" and lies("png", b"")[1] == "ocr_offen"
    m = email.message.EmailMessage(); m["Subject"] = "Fristverlängerung"; m.set_content("Anbei der Schriftsatz.")
    m.add_attachment(docx, maintype="application", subtype="octet-stream", filename="Klage.docx")
    m.add_attachment(b"kaputt", maintype="application", subtype="pdf", filename="Defekt.pdf")
    t = lies("eml", m.as_bytes())[0]
    assert all(x in t for x in ("Fristverlängerung", "Schriftsatz", "Widerklage", "Defekt.pdf")), t
    def pdf(satz):
        inhalt = f"BT /F1 24 Tf 60 700 Td ({satz}) Tj ET"
        teile = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
                 f"<</Length {len(inhalt)}>>stream\n{inhalt}\nendstream", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
        return ("%PDF-1.4\n" + "".join(f"{n} 0 obj{t}endobj\n" for n, t in enumerate(teile, 1)) + "trailer<</Root 1 0 R>>").encode()
    t, stand = lies("pdf", pdf("Die Berufung wird als unzulaessig verworfen."))
    assert "Berufung" in t and stand == "gelesen", (t, stand)
    assert lies("pdf", pdf("Kurz"))[1] == "ocr_offen"
    assert "Berufung" in erkenne("pdf", pdf("Die Berufung wird verworfen"))
    einrichten_office()
    fertig = wandle({"gut": ("rtf", rb"{\rtf1\ansi Die Klage ist begr\'fcndet.}"), "kaputt": ("docx", docx[:60])})
    # Eine kaputte Datei darf die übrigen nicht mitreißen.
    assert "Klage ist begründet" in lies("pdf", fertig["gut"])[0], fertig.keys()
    print("alles in Ordnung")


def main():
    if "--pruefen" in sys.argv:
        return pruefen()
    print("Textleser läuft.", flush=True)
    einrichten_office()
    zahl, ansichten = 0, Ansichten()
    while True:
        try:
            if ansichten.schwung():
                continue
            arbeit, scan = offene("is.null", 50), False
            if not arbeit:
                # Einzeln, damit neue Dateien nicht hinter langen Scans warten.
                arbeit, scan = offene("eq.ocr_offen", 1), True
            for d in arbeit:
                bearbeite(d, scan)
                zahl += 1
                if zahl % 200 == 0:
                    print(f"{zahl} Dokumente bearbeitet", flush=True)
            if not arbeit:
                time.sleep(5)
        except (urllib.error.URLError, OSError) as e:
            # Ohne Dateinamen und Inhalte: Protokolle sind kein Ort für Mandantendaten.
            print(f"Warte, Dienst antwortet nicht wie erwartet: {type(e).__name__} {getattr(e, 'code', '')}", flush=True)
            time.sleep(30)


if __name__ == "__main__":
    main()
