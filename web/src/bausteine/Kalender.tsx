import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { Leer } from './Bausteine'
import { datum, datumZeit, relativ, tageBis } from '../lib/format'

/**
 * Fristen, Wiedervorlagen und Termine sind drei verschiedene Dinge, und
 * man muss sie auseinanderhalten können - eine versäumte Notfrist ist ein
 * Haftungsfall, eine versäumte Wiedervorlage ein Ärgernis.
 *
 * Deshalb liegt die Unterscheidung an EINER Stelle: hier. Farbe, Reihenfolge
 * und Beschriftung kommen aus ART, der farbige Streifen und die Marke
 * nehmen dieselbe Farbe, und dasselbe gilt auf der Übersicht, im Kalender
 * und in der Akte.
 *
 * Überfälligkeit kommt als zweites Merkmal dazu und verdrängt die Art
 * nicht - sonst sähen eine überfällige Notfrist und eine überfällige
 * Wiedervorlage gleich aus.
 */

export type Art = 'notfrist' | 'frist' | 'vorfrist' | 'wiedervorlage' | 'aufgabe' | 'termin'

export const ART: Record<Art, { titel: string; mehrzahl: string }> = {
  notfrist: { titel: 'Notfrist', mehrzahl: 'Notfristen' },
  frist: { titel: 'Frist', mehrzahl: 'Fristen' },
  vorfrist: { titel: 'Vorfrist', mehrzahl: 'Vorfristen' },
  wiedervorlage: { titel: 'Wiedervorlage', mehrzahl: 'Wiedervorlagen' },
  aufgabe: { titel: 'Aufgabe', mehrzahl: 'Aufgaben' },
  termin: { titel: 'Termin', mehrzahl: 'Termine' },
}

export const ALLE_ARTEN: Art[] = [
  'notfrist',
  'frist',
  'vorfrist',
  'wiedervorlage',
  'aufgabe',
  'termin',
]

/** CSS-Variablen für eine Art – an jedes Element hängbar, das sie trägt. */
export const farbe = (art: Art) =>
  ({
    ['--art' as string]: `var(--art-${art})`,
    ['--art-hell' as string]: `var(--art-${art}-hell)`,
  }) as React.CSSProperties

export type Eintrag = {
  schluessel: string
  id: string
  art: Art
  /** Welche Tabelle dahintersteht – fürs Bearbeiten und Löschen. */
  tabelle: 'frist' | 'aufgabe' | 'termin'
  titel: string
  /** ISO: Datum bei Fristen und Aufgaben, Zeitpunkt bei Terminen. */
  wann: string | null
  mitZeit: boolean
  erledigt: boolean
  /** Gestrichen - gilt nur fuer Fristen, die nie geloescht werden. */
  gestrichen?: boolean
  /** Wie oft das Fristdatum verschoben wurde, und auf welchen Wert zuerst. */
  verschoben?: number
  urspruenglich?: string | null
  zusatz?: string | null
  akte?: { id: string; aktenzeichen: string; rubrum: string | null } | null
  roh: Record<string, unknown>
}

/**
 * Lädt alle drei Arten und mischt sie zu einer Liste.
 *
 * `von` und `bis` sind Datumsgrenzen (JJJJ-MM-TT); `akteId` beschränkt auf
 * eine Akte; `nurOffene` blendet Erledigtes aus.
 */
export function useEintraege({
  akteId,
  von,
  bis,
  termineAb,
  nurOffene = false,
  grenze = 200,
  runde = 0,
}: {
  akteId?: string
  von?: string
  bis?: string
  /**
   * Eigene Untergrenze fuer Termine. Fristen und Wiedervorlagen sind
   * ueberfaellig, solange sie offen sind - ein vergangener Termin ist
   * dagegen einfach vorbei und gehoert nicht in eine Tagesliste.
   */
  termineAb?: string
  nurOffene?: boolean
  grenze?: number
  runde?: number
}) {
  return useAbfrage<Eintrag[]>(
    async () => {
      // Fristen kommen aus der Fristenkontrolle: dort stehen auch die
      // gestrichenen, dazu die Zahl der Datumsverschiebungen und das
      // urspruenglich eingetragene Datum. Der BGH verlangt, dass beides
      // im Kalender erkennbar bleibt (XII ZB 338/24).
      let fristen = supabase
        .from('fristenkontrolle')
        .select('id, typ, bezeichnung, beschreibung, faellig_am, beginnt_am,' +
          ' erledigt_am, erledigungsvermerk, geloescht_am, akte_id,' +
          ' sachbearbeiter_id, hauptfrist_id, aktenzeichen, rubrum,' +
          ' stand, datum_geaendert, urspruenglich')
        .limit(grenze)
      let aufgaben = supabase
        .from('aufgabe')
        .select('id, typ, betreff, beschreibung, faellig_am, erledigt_am, prioritaet,' +
          ' akte_id, zustaendig_id, akte:akte_id(id, aktenzeichen, rubrum)')
        .is('geloescht_am', null)
        .limit(grenze)
      let termine = supabase
        .from('termin')
        .select('id, betreff, beginnt_am, endet_am, ganztaegig, ort, raum, notiz,' +
          ' privat, erledigt_am, wahrnehmender_id, akte_id,' +
          ' akte:akte_id(id, aktenzeichen, rubrum)')
        .is('geloescht_am', null)
        .limit(grenze)

      if (akteId) {
        fristen = fristen.eq('akte_id', akteId)
        aufgaben = aufgaben.eq('akte_id', akteId)
        termine = termine.eq('akte_id', akteId)
      }
      if (von) {
        fristen = fristen.gte('faellig_am', von)
        aufgaben = aufgaben.gte('faellig_am', von)
      }
      const terminVon = termineAb ?? von
      if (terminVon) termine = termine.gte('beginnt_am', terminVon)
      if (bis) {
        fristen = fristen.lte('faellig_am', bis)
        aufgaben = aufgaben.lte('faellig_am', bis)
        termine = termine.lt('beginnt_am', bis + 'T23:59:59')
      }
      if (nurOffene) {
        fristen = fristen.is('erledigt_am', null)
        aufgaben = aufgaben.is('erledigt_am', null)
        termine = termine.is('erledigt_am', null)
      }

      const [f, g, t] = await Promise.all([fristen, aufgaben, termine])
      const fehler = f.error ?? g.error ?? t.error
      if (fehler) return { data: null, error: fehler }

      const eintraege: Eintrag[] = [
        ...((f.data ?? []) as never[]).map((r: any) => ({
          schluessel: 'f' + r.id,
          id: r.id,
          art: (r.typ as Art) ?? 'frist',
          tabelle: 'frist' as const,
          titel: r.bezeichnung,
          wann: r.faellig_am,
          mitZeit: false,
          erledigt: !!r.erledigt_am,
          gestrichen: !!r.geloescht_am,
          verschoben: Number(r.datum_geaendert ?? 0),
          urspruenglich: r.urspruenglich ?? null,
          zusatz: r.beschreibung,
          akte: r.akte_id
            ? { id: r.akte_id, aktenzeichen: r.aktenzeichen, rubrum: r.rubrum }
            : null,
          roh: r,
        })),
        ...((g.data ?? []) as never[]).map((r: any) => ({
          schluessel: 'a' + r.id,
          id: r.id,
          art: (r.typ === 'wiedervorlage' ? 'wiedervorlage' : 'aufgabe') as Art,
          tabelle: 'aufgabe' as const,
          titel: r.betreff ?? ART[r.typ === 'wiedervorlage' ? 'wiedervorlage' : 'aufgabe'].titel,
          wann: r.faellig_am,
          mitZeit: false,
          erledigt: !!r.erledigt_am,
          zusatz: r.beschreibung,
          akte: r.akte ?? null,
          roh: r,
        })),
        ...((t.data ?? []) as never[]).map((r: any) => ({
          schluessel: 't' + r.id,
          id: r.id,
          art: 'termin' as Art,
          tabelle: 'termin' as const,
          titel: r.betreff,
          wann: r.beginnt_am,
          mitZeit: !r.ganztaegig,
          erledigt: !!r.erledigt_am,
          zusatz: [r.ort, r.raum].filter(Boolean).join(', ') || r.notiz,
          akte: r.akte ?? null,
          roh: r,
        })),
      ]

      eintraege.sort((x, y) => (x.wann ?? '9999').localeCompare(y.wann ?? '9999'))
      return { data: eintraege, error: null }
    },
    [akteId, von, bis, termineAb, nurOffene, grenze, runde],
  )
}

/* --- Filterleiste -------------------------------------------------------- */

export function ArtFilter({
  gewaehlt,
  setzen,
  zaehler,
}: {
  gewaehlt: Art[]
  setzen: (a: Art[]) => void
  zaehler?: Partial<Record<Art, number>>
}) {
  function umschalten(a: Art) {
    setzen(gewaehlt.includes(a) ? gewaehlt.filter((x) => x !== a) : [...gewaehlt, a])
  }
  return (
    <div className="artfilter" role="group" aria-label="Arten ein- und ausblenden">
      {ALLE_ARTEN.map((a) => (
        <button
          key={a}
          type="button"
          style={farbe(a)}
          aria-pressed={gewaehlt.includes(a)}
          onClick={() => umschalten(a)}
        >
          <span className="punkt" aria-hidden="true" />
          {ART[a].mehrzahl}
          {zaehler?.[a] !== undefined && <span className="zahl">{zaehler[a]}</span>}
        </button>
      ))}
    </div>
  )
}

/* --- Liste --------------------------------------------------------------- */

export function EintragsListe({
  eintraege,
  leerTitel = 'Nichts eingetragen',
  leerText,
  mitAkte = true,
  werkzeug,
  oeffnen,
  erledigen,
}: {
  eintraege: Eintrag[]
  leerTitel?: string
  leerText?: string
  mitAkte?: boolean
  werkzeug?: (e: Eintrag) => React.ReactNode
  /** Klick auf den Titel – öffnet den Eintrag zum Ansehen und Ändern. */
  oeffnen?: (e: Eintrag) => void
  /** Abhaken, ohne die Maske zu öffnen. */
  erledigen?: (e: Eintrag) => void
}) {
  if (eintraege.length === 0) {
    return <Leer titel={leerTitel} text={leerText} />
  }
  return (
    <ul className="eintraege">
      {eintraege.map((e) => {
        // Ein vergangener Termin ist vorbei, nicht überfällig - und er
        // will auch nicht abgehakt werden. Überfällig sind nur Dinge, die
        // noch zu tun sind: Fristen, Wiedervorlagen, Aufgaben.
        const zuTun = e.art !== 'termin'
        const tage =
          e.erledigt || e.gestrichen || !zuTun ? null : tageBis(e.wann)
        const ueberfaellig = tage !== null && tage < 0
        return (
          <li
            key={e.schluessel}
            className={
              e.gestrichen
                ? 'eintrag gestrichen'
                : e.erledigt && zuTun
                  ? 'eintrag erledigt'
                  : 'eintrag'
            }
            style={farbe(e.art)}
          >
            <span className="streifen" aria-hidden="true" />
            <span className="wann">
              {e.wann ? (e.mitZeit ? datumZeit(e.wann) : datum(e.wann)) : 'ohne Datum'}
              {!e.erledigt && e.wann && (
                <div style={{ fontSize: '0.72rem' }}>{relativ(e.wann)}</div>
              )}
            </span>
            <span className="was">
              <span className="kopfzeile">
                {oeffnen ? (
                  <button
                    type="button"
                    className="eintrag-titel"
                    onClick={() => oeffnen(e)}
                  >
                    {e.titel}
                  </button>
                ) : (
                  <strong style={{ flex: 1 }}>{e.titel}</strong>
                )}
                <span className="mark art">{ART[e.art].titel}</span>
                {e.gestrichen && <span className="mark gefahr">gestrichen</span>}
                {e.erledigt && zuTun && !e.gestrichen && (
                  <span className="mark gut">erledigt</span>
                )}
                {ueberfaellig && <span className="mark gefahr">überfällig</span>}
                {!!e.verschoben && (
                  <span
                    className="mark warn"
                    title={
                      e.urspruenglich
                        ? `zuerst eingetragen auf ${datum(e.urspruenglich)}`
                        : undefined
                    }
                  >
                    {e.verschoben}× verschoben
                  </span>
                )}
                {erledigen && zuTun && !e.erledigt && !e.gestrichen && (
                  <button
                    type="button"
                    className="knopf schlicht"
                    style={{ padding: '0 5px', color: 'var(--gut)' }}
                    onClick={() => erledigen(e)}
                  >
                    erledigen
                  </button>
                )}
                {werkzeug?.(e)}
              </span>
              {e.zusatz && <div className="notiz">{e.zusatz}</div>}
              {mitAkte && e.akte && (
                <div className="notiz">
                  <Link to={`/akten/${e.akte.id}`}>{e.akte.aktenzeichen}</Link>
                  {e.akte.rubrum ? ` · ${e.akte.rubrum}` : ''}
                </div>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Abhaken. Bei einer Frist ist zusätzlich festzuhalten, wer sie erledigt
 * hat - die Zusicherung frist_erledigung_vollstaendig verlangt beides
 * zusammen.
 */
/**
 * Eine Frist wird gestrichen, nicht geloescht - sie muss im Kalender
 * erkennbar bleiben. Die Datenbank weist ein DELETE ohnehin ab.
 */
export async function fristStreichen(
  e: Eintrag,
  zurueck = false,
): Promise<string | null> {
  const { error } = await supabase
    .from('frist')
    .update({ geloescht_am: zurueck ? null : new Date().toISOString() })
    .eq('id', e.id)
  return error?.message ?? null
}

export async function eintragErledigen(e: Eintrag): Promise<string | null> {
  const heute = new Date().toLocaleDateString('sv-SE')
  if (e.tabelle === 'frist') {
    const { data } = await supabase.rpc('aktueller_mitarbeiter')
    const { error } = await supabase
      .from('frist')
      .update({ erledigt_am: heute, erledigt_von: data ?? null })
      .eq('id', e.id)
    return error?.message ?? null
  }
  const { error } = await supabase
    .from(e.tabelle)
    .update({ erledigt_am: heute })
    .eq('id', e.id)
  return error?.message ?? null
}

export function zaehlen(eintraege: Eintrag[]): Partial<Record<Art, number>> {
  const z: Partial<Record<Art, number>> = {}
  for (const e of eintraege) z[e.art] = (z[e.art] ?? 0) + 1
  return z
}
