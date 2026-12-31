import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { AktenWahl } from '../bausteine/Suchwahl'
import { useSitzung } from '../anmeldung/Sitzung'
import { FehlerMeldung, Lade, Leer, Marke, Tafel } from '../bausteine/Bausteine'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { Vorschau, istAnzeigbar } from '../bausteine/Vorschau'
import { inPapierkorb } from '../lib/dateien'
import { datumZeit, groesse } from '../lib/format'

type Datei = {
  dokument_id: string
  dateiname: string
  endung: string | null
  mime_typ: string | null
  groesse_bytes: number | null
  storage_schluessel: string | null
  ist_platzhalter: boolean
  pfad_original: string | null
}

/** Eine Datei an einer Nachricht, mit dem Weg zu ihrem Papierkorb. */
type Anhang = Datei & {
  /** Haengt sie an einem Vorgang oder steht sie fuer sich? Davon haengt
      ab, welcher Datensatz in den Papierkorb wandert. */
  art: 'zuordnung' | 'dokument'
  /** Der Schluessel des Datensatzes, nicht der der Datei. */
  satz_id: string
}

type Eingang = {
  id: string
  kanal: string
  betreff: string | null
  absender: string | null
  empfangen_am: string | null
  gesendet_am: string | null
  signiert: boolean
  akte_id: string | null
  dokument_id: string | null
  // PostgREST gibt eine Beziehung zu genau einem Datensatz je nach Fassung
  // als Objekt oder als einelementige Liste zurueck. Beides zulassen und
  // mit eins() aufloesen - sonst haengt die Anzeige an einer Version.
  dokument: Datei | Datei[] | null
  vorgang:
    | { vorgang_dokument: { id: string; dokument: Datei | Datei[] | null }[] }
    | { vorgang_dokument: { id: string; dokument: Datei | Datei[] | null }[] }[]
    | null
}

function eins<T>(x: T | T[] | null | undefined): T | null {
  if (!x) return null
  return Array.isArray(x) ? (x[0] ?? null) : x
}

/**
 * Die Dateien einer Nachricht, aus beiden Quellen zusammengesetzt: den
 * Anhaengen am Vorgang und - falls es die nicht gibt - der Datei, die
 * direkt an der Nachricht haengt. Bei beA ist das der Normalfall: der
 * Schriftsatz haengt am Vorgang, die Nachricht selbst nur als .eml.
 */
function anhaenge(n: Eingang): Anhang[] {
  const ausVorgang = (eins(n.vorgang)?.vorgang_dokument ?? [])
    .map((v) => ({ satz_id: v.id, datei: eins(v.dokument) }))
    .filter((v) => v.datei)
    .map((v) => ({ ...v.datei!, art: 'zuordnung' as const, satz_id: v.satz_id }))
  if (ausVorgang.length > 0) return ausVorgang

  const direkt = eins(n.dokument)
  if (direkt && n.dokument_id) {
    return [{ ...direkt, art: 'dokument' as const, satz_id: n.dokument_id }]
  }
  return []
}

const KANAL_TEXT: Record<string, string> = {
  bea: 'beA',
  email: 'E-Mail',
  egvp: 'EGVP',
  brief: 'Brief',
  fax: 'Fax',
  telefon: 'Telefon',
  sonstiges: 'sonstiges',
}

/**
 * Der Posteingang ist der Anfang jeder Aktenbearbeitung: was hereinkommt,
 * wird gesichtet, einer Akte zugeordnet oder bewusst verworfen. Solange
 * gesichtet_am NULL ist, liegt eine Nachricht hier.
 */
export function Posteingang({ grenze = 12 }: { grenze?: number } = {}) {
  const { mitarbeiter } = useSitzung()
  const [runde, setRunde] = useState(0)
  const [offen, setOffen] = useState<string | null>(null)
  const [arbeitet, setArbeitet] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [schau, setSchau] = useState<Anhang | null>(null)
  const [weg, setWeg] = useState<Anhang | null>(null)

  const eingang = useAbfrage<Eingang[]>(
    () =>
      supabase
        .from('nachricht')
        .select(
          'id, kanal, betreff, absender, empfangen_am, gesendet_am, signiert,' +
            ' akte_id, dokument_id,' +
            ' dokument:dokument_id(dokument_id:id, dateiname, endung, mime_typ, groesse_bytes,' +
            ' storage_schluessel, ist_platzhalter, pfad_original),' +
            ' vorgang:vorgang_id(vorgang_dokument(id,' +
            ' dokument:dokument_id(dokument_id:id, dateiname, endung, mime_typ, groesse_bytes,' +
            ' storage_schluessel, ist_platzhalter, pfad_original)))',
        )
        .eq('richtung', 'eingang')
        .is('gesichtet_am', null)
        .order('empfangen_am', { ascending: false, nullsFirst: false })
        .limit(grenze) as never,
    [runde, grenze],
  )

  async function sichten(id: string, akteId: string | null) {
    if (!mitarbeiter) return
    setArbeitet(id)
    setFehler(null)
    const { error } = await supabase
      .from('nachricht')
      .update({
        gesichtet_am: new Date().toISOString(),
        gesichtet_von: mitarbeiter.id,
        ...(akteId ? { akte_id: akteId } : {}),
      })
      .eq('id', id)
    setArbeitet(null)
    if (error) setFehler(error.message)
    else {
      setOffen(null)
      setRunde((r) => r + 1)
    }
  }

  return (
    <Tafel
      titel="Posteingang"
      werkzeug={
        <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
          ungesichtet, neueste zuerst
        </span>
      }
    >
      {fehler && <FehlerMeldung text={fehler} />}

      {eingang.laedt ? (
        <Lade was="Posteingang" />
      ) : eingang.fehler ? (
        <FehlerMeldung text={eingang.fehler} erneut={eingang.neuLaden} />
      ) : (eingang.daten?.length ?? 0) === 0 ? (
        <Leer titel="Posteingang leer" text="Alles gesichtet." />
      ) : (
        <ul className="zeitstrahl" style={{ padding: '4px 15px' }}>
          {eingang.daten!.map((n) => (
            <li key={n.id} style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}>
              <span className="wann">{datumZeit(n.empfangen_am ?? n.gesendet_am)}</span>
              <span className="was">
                <Marke ton={n.kanal === 'bea' ? 'akzent' : 'neutral'}>
                  {KANAL_TEXT[n.kanal] ?? n.kanal}
                </Marke>{' '}
                {n.signiert && <Marke ton="gut">signiert</Marke>}{' '}
                <strong>{n.betreff ?? <i>ohne Betreff</i>}</strong>
                {n.absender && <div className="notiz">von {n.absender}</div>}

                {/* Die Dateien der Nachricht. Vorher waren sie hier gar
                    nicht zu sehen - bei beA liegt der Schriftsatz aber
                    genau hier, und ohne ihn lässt sich nicht entscheiden,
                    zu welcher Akte die Nachricht gehört. */}
                {anhaenge(n).length > 0 && (
                  <ul
                    style={{
                      listStyle: 'none',
                      margin: '6px 0 0',
                      padding: 0,
                      display: 'grid',
                      gap: 2,
                    }}
                  >
                    {anhaenge(n).map((a) => (
                      <li
                        key={a.satz_id}
                        style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}
                      >
                        <span style={{ flex: 1, minWidth: 0 }}>
                          {a.storage_schluessel ? (
                            <button
                              type="button"
                              className="knopf schlicht"
                              style={{
                                padding: 0,
                                color: 'var(--akzent)',
                                fontSize: '0.84rem',
                                textAlign: 'left',
                              }}
                              onClick={() => setSchau(a)}
                              title={
                                istAnzeigbar(a)
                                  ? 'Ansehen'
                                  : 'Format kann der Browser nicht zeigen'
                              }
                            >
                              {a.dateiname}
                            </button>
                          ) : (
                            <span style={{ fontSize: '0.84rem' }}>
                              {a.dateiname} <Marke>nicht im Speicher</Marke>
                            </span>
                          )}
                          <span
                            style={{
                              color: 'var(--tinte-schwach)',
                              fontSize: '0.76rem',
                              marginLeft: 6,
                            }}
                          >
                            {groesse(a.groesse_bytes)}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="knopf schlicht"
                          style={{ color: 'var(--gefahr)', padding: '0 4px' }}
                          aria-label={`${a.dateiname} löschen`}
                          title="In den Papierkorb"
                          onClick={() => setWeg(a)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <button
                    className="knopf schlicht"
                    type="button"
                    disabled={arbeitet === n.id}
                    onClick={() => setOffen(offen === n.id ? null : n.id)}
                  >
                    {offen === n.id ? 'Abbrechen' : 'Akte zuordnen'}
                  </button>
                  <button
                    className="knopf schlicht"
                    type="button"
                    disabled={arbeitet === n.id}
                    onClick={() => void sichten(n.id, null)}
                  >
                    {arbeitet === n.id ? 'Moment …' : 'Nur gesichtet'}
                  </button>
                </div>

                {offen === n.id && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: 10,
                      background: 'var(--flaeche-leise)',
                      borderRadius: 'var(--radius)',
                    }}
                  >
                    <AktenWahl
                      id={`zu-${n.id}`}
                      gewaehlt={null}
                      waehlen={(a) => {
                        if (a) void sichten(n.id, a.id)
                      }}
                    />
                  </div>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {schau && <Vorschau datei={schau} schliessen={() => setSchau(null)} />}

      {weg && (
        <LoeschDialog
          titel="Datei in den Papierkorb"
          was={<strong>{weg.dateiname}</strong>}
          hinweis={
            weg.art === 'zuordnung'
              ? 'Die Datei wandert in den Papierkorb und lässt sich von dort wieder an diese Nachricht zurückholen.'
              : 'Die Datei wandert in den Papierkorb. Zurückgeholt landet sie im Posteingang.'
          }
          knopfText="In den Papierkorb"
          ausfuehren={async () => {
            const f = await inPapierkorb(
              weg.art,
              weg.satz_id,
              weg.dateiname,
              weg.storage_schluessel,
            )
            if (!f) {
              setWeg(null)
              setRunde((r) => r + 1)
            }
            return { error: f ? { message: f } : null }
          }}
          schliessen={() => setWeg(null)}
        />
      )}
    </Tafel>
  )
}
