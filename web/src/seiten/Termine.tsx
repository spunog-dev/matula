import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { FehlerMeldung, Lade, Tafel } from '../bausteine/Bausteine'
import { Aktionsleiste } from '../bausteine/Aktionsleiste'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import {
  ALLE_ARTEN,
  ART,
  ArtFilter,
  EintragsListe,
  useEintraege,
  zaehlen,
  eintragErledigen,
  fristStreichen,
  type Art,
  type Eintrag,
} from '../bausteine/Kalender'
import { EintragOeffnen } from '../formulare/EintragOeffnen'
import { datum, monat, zahl } from '../lib/format'

const heuteISO = () => new Date().toLocaleDateString('sv-SE')

/**
 * Der Kalender zeigt alle drei Arten nebeneinander - Fristen,
 * Wiedervorlagen und Termine -, jede in ihrer Farbe und einzeln
 * ausblendbar. Dieselbe Liste und dieselben Farben benutzen die Übersicht
 * und die Akte; die Unterscheidung steht in bausteine/Kalender.tsx.
 */
export function Termine() {
  const [params, setParams] = useSearchParams()
  const [runde, setRunde] = useState(0)
  const [bearbeiten, setBearbeiten] = useState<Eintrag | null>(null)
  const [weg, setWeg] = useState<Eintrag | null>(null)

  const richtung = (params.get('r') ?? 'kommend') as 'kommend' | 'vergangen'
  const nurOffene = params.get('o') !== 'alle'
  const arten = artenLesen(params.get('a'))
  const heute = heuteISO()

  const lage = useEintraege({
    von: richtung === 'kommend' ? heute : undefined,
    bis: richtung === 'vergangen' ? heute : undefined,
    nurOffene,
    grenze: 250,
    runde,
  })

  const alle = lage.daten ?? []
  const gezeigt = alle.filter((e) => arten.includes(e.art))
  const gruppen = gruppieren(
    richtung === 'kommend' ? gezeigt : [...gezeigt].reverse(),
  )

  function setzen(name: string, wert: string | null) {
    const neu = new URLSearchParams(params)
    if (wert) neu.set(name, wert)
    else neu.delete(name)
    setParams(neu, { replace: true })
  }

  return (
    <>
      <div className="kopf">
        <div>
          <h1>Kalender</h1>
          <p className="unterzeile">
            Fristen, Wiedervorlagen und Termine nebeneinander – jede Art in ihrer
            Farbe, einzeln ausblendbar.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <div className="knopfgruppe">
            <button
              type="button"
              aria-pressed={richtung === 'kommend'}
              onClick={() => setzen('r', 'kommend')}
            >
              Kommend
            </button>
            <button
              type="button"
              aria-pressed={richtung === 'vergangen'}
              onClick={() => setzen('r', 'vergangen')}
            >
              Vergangen
            </button>
          </div>
          <div className="knopfgruppe">
            <button
              type="button"
              aria-pressed={nurOffene}
              onClick={() => setzen('o', null)}
            >
              Offen
            </button>
            <button
              type="button"
              aria-pressed={!nurOffene}
              onClick={() => setzen('o', 'alle')}
            >
              Mit erledigten
            </button>
          </div>
        </div>
      </div>

      <Aktionsleiste
        nachAenderung={() => setRunde((r) => r + 1)}
        ohne={['akte', 'kontakt', 'notiz']}
      />

      <Tafel
        titel={
          <ArtFilter
            gewaehlt={arten}
            setzen={(a) => setzen('a', a.length === ALLE_ARTEN.length ? null : a.join(','))}
            zaehler={zaehlen(alle)}
          />
        }
        werkzeug={
          <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
            {zahl(gezeigt.length)} von {zahl(alle.length)}
          </span>
        }
      >
        {lage.laedt ? (
          <Lade was="Kalender" />
        ) : lage.fehler ? (
          <FehlerMeldung text={lage.fehler} erneut={lage.neuLaden} />
        ) : gruppen.length === 0 ? (
          <EintragsListe
            eintraege={[]}
            leerTitel={
              richtung === 'kommend' ? 'Nichts Kommendes' : 'Nichts Vergangenes'
            }
            leerText={
              arten.length < ALLE_ARTEN.length
                ? 'Vielleicht ist eine Art ausgeblendet.'
                : 'Sobald etwas eingetragen wird, steht es hier.'
            }
          />
        ) : (
          gruppen.map(([ueberschrift, zeilen]) => (
            <div key={ueberschrift}>
              <div
                style={{
                  padding: '8px 15px 4px',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.07em',
                  color: 'var(--tinte-schwach)',
                  borderTop: '1px solid var(--rand)',
                  background: 'var(--flaeche-leise)',
                }}
              >
                {ueberschrift}
              </div>
              <EintragsListe
                eintraege={zeilen}
                oeffnen={setBearbeiten}
                erledigen={async (e) => {
                  await eintragErledigen(e)
                  setRunde((r) => r + 1)
                }}
                werkzeug={(e) => (
                  <>
                    {!e.gestrichen && (
                      <button
                        type="button"
                        className="knopf schlicht"
                        style={{ padding: '0 5px', color: 'var(--gefahr)' }}
                        onClick={() => setWeg(e)}
                      >
                        {e.tabelle === 'frist' ? 'streichen' : 'löschen'}
                      </button>
                    )}
                    {e.gestrichen && (
                      <button
                        type="button"
                        className="knopf schlicht"
                        style={{ padding: '0 5px', color: 'var(--gut)' }}
                        onClick={async () => {
                          await fristStreichen(e, true)
                          setRunde((r) => r + 1)
                        }}
                      >
                        zurückholen
                      </button>
                    )}
                  </>
                )}
              />
            </div>
          ))
        )}
      </Tafel>

      {bearbeiten && (
        <EintragOeffnen
          eintrag={bearbeiten}
          schliessen={() => setBearbeiten(null)}
          fertig={() => {
            setBearbeiten(null)
            setRunde((r) => r + 1)
          }}
        />
      )}

      {weg && (
        <LoeschDialog
          titel={
            weg.tabelle === 'frist'
              ? `${ART[weg.art].titel} streichen`
              : `${ART[weg.art].titel} löschen`
          }
          was={
            <>
              <strong>{weg.titel}</strong>
              {weg.wann ? ` vom ${datum(weg.wann)}` : ''}
              {weg.tabelle === 'frist' ? ' wird gestrichen.' : ' wird entfernt.'}
            </>
          }
          hinweis={
            weg.tabelle === 'frist'
              ? 'Sie bleibt im Kalender stehen, durchgestrichen, mit Datum und Namen – so verlangt es der BGH. Zurückholen ist jederzeit möglich.'
              : undefined
          }
          knopfText={weg.tabelle === 'frist' ? 'Streichen' : 'Löschen'}
          ausfuehren={async () => {
            const error =
              weg.tabelle === 'frist'
                ? await fristStreichen(weg).then((m) => (m ? { message: m } : null))
                : await supabase
                    .from(weg.tabelle)
                    .delete()
                    .eq('id', weg.id)
                    .then((r) => r.error)
            if (!error) {
              setWeg(null)
              setRunde((r) => r + 1)
            }
            return { error: error ? { message: error.message } : null }
          }}
          schliessen={() => setWeg(null)}
        />
      )}
    </>
  )
}

function artenLesen(roh: string | null): Art[] {
  if (!roh) return ALLE_ARTEN
  const teile = roh.split(',').filter((x): x is Art => (ALLE_ARTEN as string[]).includes(x))
  return teile.length ? teile : ALLE_ARTEN
}

function gruppieren(eintraege: Eintrag[]): [string, Eintrag[]][] {
  const karte = new Map<string, Eintrag[]>()
  for (const e of eintraege) {
    const schluessel = e.wann ? monat(e.wann) : 'Ohne Datum'
    if (!karte.has(schluessel)) karte.set(schluessel, [])
    karte.get(schluessel)!.push(e)
  }
  return [...karte.entries()]
}
