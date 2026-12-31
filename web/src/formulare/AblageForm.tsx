import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { FehlerMeldung } from '../bausteine/Bausteine'
import { Dialog } from '../bausteine/Dialog'
import { Abschnitt, Auswahl, Gruppe, Text, nz } from './Felder'
import { datum, geld, zahl } from '../lib/format'

type Befund = {
  befund: string
  anzahl: number
  betrag: string | null
  sperrt: boolean
}

const GRUENDE = [
  'Mandat beendet',
  'Vergleich geschlossen',
  'Urteil rechtskräftig',
  'Klage zurückgenommen',
  'Mandat niedergelegt',
  'Vollstreckung erledigt',
  'Keine Beauftragung',
]

/**
 * Eine Akte ablegen ist kein Umschalten eines Feldes.
 *
 * Erst wird geprüft, was offen ist – laufende Fristen sperren, alles
 * andere ist ein Hinweis. Dann werden die Ablagedaten erfasst, und die
 * Datenbank zieht die nächste Ablagenummer. Die Aufbewahrungsfrist rechnet
 * § 50 Abs. 1 BRAO: sechs Jahre nach Ablauf des Kalenderjahres.
 */
export function AblageForm({
  akte,
  schliessen,
  fertig,
}: {
  akte: { id: string; aktenzeichen: string; rubrum: string | null }
  schliessen: () => void
  fertig: (nummer: number) => void
}) {
  const heute = new Date().toLocaleDateString('sv-SE')
  const [ablagedatum, setAblagedatum] = useState(heute)
  const [grund, setGrund] = useState('')
  const [eigenerGrund, setEigenerGrund] = useState('')
  const [archivbox, setArchivbox] = useState('')
  const [standort, setStandort] = useState('')
  const [aufbewahrung, setAufbewahrung] = useState('')
  const [nummer, setNummer] = useState<number | null>(null)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  const pruefung = useAbfrage<Befund[]>(
    () => supabase.rpc('ablage_pruefen', { p_akte: akte.id }) as never,
    [akte.id],
  )

  // Vorschläge aus dem Bestand: Archivboxen und Standorte wachsen mit.
  const bestand = useAbfrage<{ archivbox: string | null; standort: string | null }[]>(
    () =>
      supabase
        .from('akte')
        .select('archivbox, standort')
        .not('archivbox', 'is', null)
        .limit(500) as never,
    [],
  )
  const boxen = [
    ...new Set((bestand.daten ?? []).map((b) => b.archivbox).filter(Boolean)),
  ].sort() as string[]
  const orte = [
    ...new Set((bestand.daten ?? []).map((b) => b.standort).filter(Boolean)),
  ].sort() as string[]

  // Nächste Nummer und Aufbewahrungsfrist vorrechnen lassen.
  useEffect(() => {
    supabase.rpc('naechste_ablagenummer').then(({ data }) => {
      if (typeof data === 'number') setNummer(data)
    })
  }, [])

  useEffect(() => {
    supabase
      .rpc('aufbewahrung_bis', { p_ende: ablagedatum })
      .then(({ data }) => {
        if (typeof data === 'string') setAufbewahrung(data)
      })
  }, [ablagedatum])

  const sperren = (pruefung.daten ?? []).filter((b) => b.sperrt)
  const hinweise = (pruefung.daten ?? []).filter((b) => !b.sperrt)
  const gesperrt = sperren.length > 0

  async function ablegen(e: FormEvent) {
    e.preventDefault()
    setLaeuft(true)
    setFehler(null)
    const { data, error } = await supabase.rpc('akte_ablegen', {
      p_akte: akte.id,
      p_grund: nz(grund === '__eigen' ? eigenerGrund : grund),
      p_archivbox: nz(archivbox),
      p_standort: nz(standort),
      p_aufbewahrung: nz(aufbewahrung),
      p_datum: ablagedatum,
    })
    setLaeuft(false)
    if (error) return setFehler(error.message)
    fertig(typeof data === 'number' ? data : 0)
  }

  return (
    <Dialog
      titel="Akte ablegen"
      unterzeile={`${akte.aktenzeichen} · ${akte.rubrum ?? ''}`}
      schliessen={schliessen}
      fuss={
        <>
          {nummer !== null && (
            <span className="links" style={{ fontSize: '0.84rem', color: 'var(--tinte-leise)' }}>
              Ablagenummer <strong>{nummer}</strong>
            </span>
          )}
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button
            type="submit"
            form="ablageform"
            className="knopf haupt"
            disabled={laeuft || gesperrt || !pruefung.daten}
          >
            {laeuft ? 'Legt ab …' : 'Ablegen'}
          </button>
        </>
      }
    >
      <form id="ablageform" className="dialog-koerper" onSubmit={ablegen}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        {pruefung.laedt ? (
          <p style={{ color: 'var(--tinte-schwach)', fontSize: '0.86rem' }}>
            Akte wird geprüft …
          </p>
        ) : pruefung.fehler ? (
          <FehlerMeldung text={`Die Akte ließ sich nicht prüfen: ${pruefung.fehler}`} erneut={pruefung.neuLaden} />
        ) : (
          <>
            {gesperrt && (
              <div className="warnkasten" style={{ marginBottom: 14 }}>
                <strong>Diese Akte lässt sich noch nicht ablegen.</strong>
                <ul>
                  {sperren.map((b) => (
                    <li key={b.befund}>
                      {zahl(Number(b.anzahl))} {b.befund}
                    </li>
                  ))}
                </ul>
                Eine abgelegte Akte mit laufender Frist ist der Anfang eines
                Haftungsfalls. Erst erledigen oder streichen.
              </div>
            )}

            {hinweise.length > 0 && (
              <div
                style={{
                  background: 'var(--warn-hell)',
                  border: '1px solid color-mix(in srgb, var(--warn) 30%, transparent)',
                  borderRadius: 'var(--radius)',
                  padding: '11px 13px',
                  fontSize: '0.875rem',
                  marginBottom: 14,
                }}
              >
                <strong style={{ color: 'var(--warn)' }}>Zu bedenken:</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {hinweise.map((b) => (
                    <li key={b.befund}>
                      {zahl(Number(b.anzahl))} {b.befund}
                      {b.betrag && Number(b.betrag) > 0 && (
                        <> über {geld(b.betrag)}</>
                      )}
                    </li>
                  ))}
                </ul>
                Die Ablage ist trotzdem möglich.
              </div>
            )}

            {!gesperrt && hinweise.length === 0 && (
              <p
                style={{
                  color: 'var(--gut)',
                  fontSize: '0.875rem',
                  marginTop: 0,
                  marginBottom: 14,
                }}
              >
                Keine offenen Fristen, Aufgaben oder Posten. Die Akte ist bereit.
              </p>
            )}
          </>
        )}

        <Abschnitt titel="Ablage">
          <Gruppe>
            <Text
              id="abldatum"
              titel="Abgelegt am"
              art="date"
              wert={ablagedatum}
              setzen={setAblagedatum}
            />
            <Auswahl
              id="ablgrund"
              titel="Grund"
              wert={grund}
              setzen={setGrund}
              leerText="— ohne Angabe —"
              werte={[
                ...GRUENDE.map((g) => ({ wert: g, text: g })),
                { wert: '__eigen', text: 'anderer Grund …' },
              ]}
            />
          </Gruppe>
          {grund === '__eigen' && (
            <div style={{ marginTop: 12 }}>
              <Gruppe eins>
                <Text
                  id="ablgrundfrei"
                  titel="Grund"
                  wert={eigenerGrund}
                  setzen={setEigenerGrund}
                />
              </Gruppe>
            </div>
          )}
        </Abschnitt>

        <Abschnitt titel="Wo die Papierakte liegt">
          <Gruppe>
            <label className="feld" htmlFor="ablbox">
              <span>Archivbox</span>
              <input
                id="ablbox"
                list="boxenliste"
                value={archivbox}
                placeholder="Archivbox 4"
                onChange={(e) => setArchivbox(e.target.value)}
              />
              <datalist id="boxenliste">
                {boxen.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
              <span className="hinweis">
                Vorhanden: {boxen.join(', ') || 'noch keine'}
              </span>
            </label>
            <label className="feld" htmlFor="ablort">
              <span>Standort</span>
              <input
                id="ablort"
                list="orteliste"
                value={standort}
                onChange={(e) => setStandort(e.target.value)}
              />
              <datalist id="orteliste">
                {orte.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </label>
          </Gruppe>
        </Abschnitt>

        <Abschnitt titel="Aufbewahrung">
          <Gruppe>
            <Text
              id="ablaufb"
              titel="Aufbewahren bis"
              art="date"
              wert={aufbewahrung}
              setzen={setAufbewahrung}
              hinweis="§ 50 Abs. 1 BRAO: sechs Jahre nach Ablauf des Kalenderjahres"
            />
          </Gruppe>
          <p className="hinweis" style={{ fontSize: '0.78rem', marginTop: 8 }}>
            Liegt zur Akte ein Titel vor, sind es 30 Jahre (§ 197 Abs. 1 Nr. 3 BGB) –
            dann das Datum von Hand setzen.
            {aufbewahrung && <> Vorgeschlagen ist der {datum(aufbewahrung)}.</>}
          </p>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
