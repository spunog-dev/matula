/**
 * Von Hand geschrieben fuer die Tabellen, die diese Fassung anfasst.
 *
 * Sobald der Supabase-Stapel laeuft, erzeugt
 *     supabase gen types typescript --schema kanzlei
 * dieselben Typen vollstaendig aus der Datenbank. Bis dahin ist das hier
 * die einzige Stelle, an der Spaltennamen doppelt stehen.
 */

export type Mitarbeiter = {
  id: string
  kuerzel: string
  name: string
  rolle: 'anwalt' | 'mitarbeiter' | 'admin'
  email: string | null
  aktiv: boolean
}

export type Referat = {
  id: string
  kuerzel: string
  bezeichnung: string
}

export type Kontakt = {
  id: string
  legacy_betnr: number | null
  typ: 'natuerliche_person' | 'organisation'
  anrede: string | null
  titel: string | null
  vorname: string | null
  nachname: string | null
  geburtsdatum: string | null
  firmenname: string | null
  rechtsform: string | null
  registergericht: string | null
  registernummer: string | null
  ust_id: string | null
  suchname: string | null
  briefanrede: string | null
  notizen: string | null
}

export type Anschrift = {
  id: string
  kontakt_id: string
  strasse: string | null
  plz: string | null
  ort: string | null
  land: string
  postfach: string | null
  zusatz: string | null
  ist_standard: boolean
}

export type Kontaktweg = {
  id: string
  kontakt_id: string
  typ: 'telefon' | 'mobil' | 'fax' | 'email' | 'web' | 'bea' | 'sonstiges'
  wert: string
  wert_normalisiert: string | null
  bezeichnung: string | null
  ist_standard: boolean
}

export type Akte = {
  id: string
  legacy_nr: number | null
  /** Die Aufschrift: was angezeigt und gedruckt wird, frei aenderbar. */
  aktenzeichen: string
  /** Die feste Kurzfassung: nummer + jahr, zusammen eindeutig, nie geaendert. */
  nummer: number
  jahr: number
  /** Das Zeichen aus dem Altsystem, z. B. XY-0003-25. */
  altzeichen: string | null
  rubrum: string | null
  art: 'mandat' | 'generalakte' | 'intern'
  referat_id: string | null
  sachbearbeiter_id: string | null
  angelegt_am: string
  gegenstand: string | null
  streitwert: string | null
  stundensatz: string | null
  abgelegt_am: string | null
  ablagenummer: string | null
  ablagegrund: string | null
  aufbewahrung_bis: string | null
  notizen: string | null
}

/** Akte samt der beiden Verweise, wie die Listen sie laden. */
export type AkteMitBezug = Akte & {
  referat: Pick<Referat, 'kuerzel' | 'bezeichnung'> | null
  sachbearbeiter: Pick<Mitarbeiter, 'kuerzel' | 'name'> | null
}

export type Beteiligungsrolle = {
  id: string
  bezeichnung: string
  gegenseite: boolean
}

export type Beteiligung = {
  id: string
  akte_id: string
  kontakt_id: string
  rang: number | null
  eigenes_az: string | null
  betreff: string | null
  rolle: Beteiligungsrolle | null
  kontakt: Kontakt | null
}

export type Dokument = {
  id: string
  sha256: string | null
  vorhanden: boolean
  dateiname: string
  endung: string | null
  groesse_bytes: number | null
  mime_typ: string | null
  pfad_original: string | null
  storage_schluessel: string | null
  ist_platzhalter: boolean
}

/** Zeile der Sicht kanzlei.dokument_akte (datenbank/1_schema.sql). */
export type DokumentMitAkte = Dokument & {
  dokument_id: string
  akte_id: string
  aktenzeichen: string
  rubrum: string | null
  zuletzt: string | null
}

export type Vorgang = {
  id: string
  akte_id: string | null
  art: string
  betreff: string | null
  zeitpunkt: string
  richtung: 'eingang' | 'ausgang' | 'intern' | null
  wichtig: boolean
  notiz_text: string | null
  bearbeiter: Pick<Mitarbeiter, 'kuerzel'> | null
  vorgang_dokument: { rolle: string; dokument: Dokument | null }[]
}

export type Termin = {
  id: string
  akte_id: string | null
  betreff: string
  beginnt_am: string
  endet_am: string | null
  ganztaegig: boolean
  ort: string | null
  raum: string | null
  notiz: string | null
  privat: boolean
  erledigt_am: string | null
  wahrnehmender: Pick<Mitarbeiter, 'kuerzel' | 'name'> | null
  akte: Pick<Akte, 'id' | 'aktenzeichen' | 'rubrum'> | null
}

export type Frist = {
  id: string
  akte_id: string
  typ: 'notfrist' | 'frist' | 'vorfrist'
  bezeichnung: string
  beschreibung: string | null
  faellig_am: string
  beginnt_am: string | null
  erledigt_am: string | null
  erledigungsvermerk: string | null
  hauptfrist_id: string | null
}

export type Aufgabe = {
  id: string
  akte_id: string | null
  typ: 'aufgabe' | 'wiedervorlage' | 'ablagepruefung'
  betreff: string | null
  beschreibung: string | null
  faellig_am: string | null
  prioritaet: 'niedrig' | 'normal' | 'hoch' | null
  erledigt_am: string | null
  akte: Pick<Akte, 'id' | 'aktenzeichen' | 'rubrum'> | null
}
