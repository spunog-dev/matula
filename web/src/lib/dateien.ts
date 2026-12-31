import { BUCKET, supabase } from './supabase'
import { sha256Hex } from './pruefsumme'

/**
 * Dateien bewegen: in den Papierkorb, wieder heraus, endgültig weg.
 *
 * Im Speicher liegt eine Datei immer dort, wo sie fachlich hingehört -
 * im Aktenordner, im Posteingang oder im Papierkorb. Löschen heißt
 * deshalb nicht entfernen, sondern verschieben; der Datensatz merkt sich
 * den neuen Ort in storage_schluessel.
 *
 * Wiederherstellen rechnet den Zielpfad frisch aus (kanzlei.papierkorb
 * liefert ihn als zurueck_pfad mit), damit ein zwischenzeitlich
 * umbenanntes Fach berücksichtigt wird.
 */

export type Papierkorbeintrag = {
  art: 'zuordnung' | 'dokument'
  schluessel: string
  dokument_id: string
  storage_schluessel: string | null
  geloescht_am: string
  geloescht_durch: string | null
  dateiname: string
  groesse_bytes: number | null
  mime_typ: string | null
  akte_id: string | null
  aktenzeichen: string | null
  rubrum: string | null
  vorgang_art: string | null
  fach: string | null
  zurueck_pfad: string | null
}

/**
 * Wie kanzlei.pfadtauglich() in der Datenbank und saeubern() im
 * Migrationswerkzeug. Der Dateispeicher nimmt im Schlüssel nur einen engen
 * Zeichenvorrat – bei einer Dateimigration sind viele Dateien an Umlauten
 * gescheitert. Alle drei Stellen, die Schlüssel bilden, müssen dieselbe
 * Regel anwenden, sonst zeigt der Datensatz ins Leere.
 *
 * Der angezeigte Dateiname bleibt davon unberührt.
 */
const UMSCHRIFT: Record<string, string> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  Ä: 'Ae',
  Ö: 'Oe',
  Ü: 'Ue',
  ß: 'ss',
}

export function saeubern(s: string | null | undefined): string {
  const umgeschrieben = (s ?? 'ohne_namen').replace(
    /[äöüÄÖÜß]/g,
    (c) => UMSCHRIFT[c] ?? c,
  )
  const ohneAkzente = umgeschrieben.normalize('NFD').replace(/[̀-ͯ]/g, '')
  return ohneAkzente.replace(/[^A-Za-z0-9._ ()-]/g, '_').trim() || 'ohne_namen'
}

async function wer(): Promise<string | null> {
  const { data } = await supabase.rpc('aktueller_mitarbeiter')
  return (data as string | null) ?? null
}

/**
 * Schreibt an `ziel`, oder an „ziel (2)“, wenn dort schon eine Datei liegt:
 * zwei „Scan.pdf“ in einer Akte dürfen sich nicht überschreiben. Gibt den
 * Ort zurück, der es geworden ist.
 */
async function ohneUeberschreiben(
  ziel: string,
  schreibe: (pfad: string) => Promise<{ error: { message: string } | null }>,
): Promise<string> {
  let pfad = ziel
  for (let n = 2; ; n++) {
    const { error } = await schreibe(pfad)
    if (!error) return pfad
    if (n > 200 || !/already exists|duplicate/i.test(error.message)) throw new Error(error.message)
    pfad = ziel.replace(/(\.[^./]+)?$/, (e) => ` (${n})${e}`)
  }
}

/** Datei verschieben, soweit eine da ist. Fehlt sie, ist das kein Grund
    zum Abbruch - der Datensatz soll trotzdem umziehen. */
async function verschieben(von: string | null, nach: string): Promise<string> {
  if (!von || von === nach) return nach
  return ohneUeberschreiben(nach, async (pfad) => {
    const { error } = await supabase.storage.from(BUCKET).move(von, pfad)
    return { error: error && /not found|does not exist/i.test(error.message) ? null : error }
  })
}

/** In den Papierkorb. `art` sagt, ob die Datei an einer Akte hing. */
export async function inPapierkorb(
  art: 'zuordnung' | 'dokument',
  schluessel: string,
  dateiname: string,
  jetzigerPfad: string | null,
): Promise<string | null> {
  let ziel = `papierkorb/${art === 'dokument' ? 'd' : 'z'}/${schluessel}/${saeubern(dateiname)}`
  try {
    ziel = await verschieben(jetzigerPfad, ziel)
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  const felder = {
    geloescht_am: new Date().toISOString(),
    geloescht_von: await wer(),
    storage_schluessel: ziel,
  }
  const tabelle = art === 'dokument' ? 'dokument' : 'vorgang_dokument'
  const { error } = await supabase.from(tabelle).update(felder).eq('id', schluessel)
  return error?.message ?? null
}

/** Zurück an den richtigen Ort – Aktenordner oder Posteingang. */
export async function wiederherstellen(e: Papierkorbeintrag): Promise<string | null> {
  let ziel =
    e.zurueck_pfad ??
    `posteingang/${e.dokument_id}/${saeubern(e.dateiname)}`
  try {
    ziel = await verschieben(e.storage_schluessel, ziel)
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  const tabelle = e.art === 'dokument' ? 'dokument' : 'vorgang_dokument'
  const { error } = await supabase
    .from(tabelle)
    .update({ geloescht_am: null, geloescht_von: null, storage_schluessel: ziel })
    .eq('id', e.schluessel)
  return error?.message ?? null
}

/** Endgültig: erst die Datei, dann der Datensatz. */
export async function endgueltigLoeschen(e: Papierkorbeintrag): Promise<string | null> {
  if (e.storage_schluessel) {
    const { error } = await supabase.storage.from(BUCKET).remove([e.storage_schluessel])
    if (error && !/not found|does not exist/i.test(error.message)) {
      return error.message
    }
  }
  const tabelle = e.art === 'dokument' ? 'dokument' : 'vorgang_dokument'
  const { error } = await supabase.from(tabelle).delete().eq('id', e.schluessel)
  return error?.message ?? null
}

/**
 * Eine Datei an einen Vorgang hängen: in den Speicher legen, Datensatz
 * anlegen (oder den mit gleicher Prüfsumme weiterverwenden), verknüpfen.
 */
export async function dateiAblegen(
  vorgangId: string,
  akteId: string,
  ordnerId: string | null,
  datei: File,
  rolle: 'dokument' | 'anlage',
  melden: (stand: 'rechnet' | 'laedt') => void = () => {},
): Promise<{ war_da: boolean; platzhalter: boolean }> {
  melden('rechnet')
  const sha = await sha256Hex(await datei.arrayBuffer())

  // Wohin die Datei gehört, rechnet die Datenbank aus - dieselbe Regel wie
  // bei der Migration und beim Verschieben.
  const { data: pfad, error: pfadFehler } = await supabase.rpc('ablagepfad', {
    p_akte: akteId,
    p_ordner: ordnerId,
    p_dateiname: datei.name,
  })
  if (pfadFehler || !pfad) throw new Error(pfadFehler?.message ?? 'Der Ablageort fehlt.')

  melden('laedt')
  const ziel = await ohneUeberschreiben(pfad as string, (p) =>
    supabase.storage.from(BUCKET).upload(p, datei, { contentType: datei.type || 'application/octet-stream' }),
  )

  // Eine Datei gleichen Inhalts kann es schon geben - dann wird ihr
  // Datensatz weiterverwendet statt ein zweiter angelegt.
  const { data: vorhanden } = await supabase
    .from('dokument')
    .select('id, ist_platzhalter')
    .eq('sha256', sha)
    .maybeSingle()

  const stand = {
    vorhanden: true,
    ist_platzhalter: false,
    groesse_bytes: datei.size,
    mime_typ: datei.type || null,
  }
  let dokumentId = vorhanden?.id as string | undefined
  if (dokumentId) {
    await supabase.from('dokument').update(stand).eq('id', dokumentId)
  } else {
    const { data: neu, error } = await supabase
      .from('dokument')
      .insert({
        ...stand,
        sha256: sha,
        dateiname: datei.name,
        endung: /\.([^.]+)$/.exec(datei.name)?.[1].toLowerCase() ?? null,
      })
      .select('id')
      .single()
    if (error || !neu) throw new Error(error?.message ?? 'Datensatz fehlgeschlagen')
    dokumentId = neu.id as string
  }

  const { error } = await supabase.from('vorgang_dokument').insert({
    vorgang_id: vorgangId,
    dokument_id: dokumentId,
    rolle,
    storage_schluessel: ziel,
  })
  if (error) throw new Error(error.message)
  return { war_da: !!vorhanden, platzhalter: !!vorhanden?.ist_platzhalter }
}

/*
 * Das Öffnen einer Datei steht nicht mehr hier. Es war eine signierte URL,
 * die der Browser dann heruntergeladen hat; jetzt zeigt bausteine/Vorschau
 * die Datei im Programm und holt sich die URL selbst - mit längerer
 * Gültigkeit, weil ein Schriftsatz Lesezeit braucht.
 */
