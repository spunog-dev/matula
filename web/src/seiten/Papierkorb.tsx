import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { FehlerMeldung, Lade, Marke, Suchfeld, Tafel } from '../bausteine/Bausteine'
import { Tabelle } from '../bausteine/Tabelle'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import {
  endgueltigLoeschen,
  wiederherstellen,
  type Papierkorbeintrag,
} from '../lib/dateien'
import { datum, groesse, relativ, zahl } from '../lib/format'
import { Vorschau } from '../bausteine/Vorschau'

/**
 * Was gelöscht wurde, liegt hier – und kommt von hier auch wieder heraus.
 * Zurück geht es an den richtigen Ort: in den Aktenordner, aus dem die
 * Datei kam, oder in den Posteingang, wenn sie nie einer Akte gehörte.
 */
export function Papierkorb() {
  const [suche, setSuche] = useState('')
  const spaet = useVerzoegert(suche)
  const [runde, setRunde] = useState(0)
  const [weg, setWeg] = useState<Papierkorbeintrag | null>(null)
  const [arbeitet, setArbeitet] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [vorschau, setVorschau] = useState<Papierkorbeintrag | null>(null)

  const eintraege = useAbfrage<Papierkorbeintrag[]>(
    () => {
      let q = supabase
        .from('papierkorb')
        .select('*')
        .order('geloescht_am', { ascending: false })
        .limit(200)
      const t = spaet.trim()
      if (t) q = q.or(enthaelt(['dateiname', 'aktenzeichen', 'rubrum'], t))
      return q as never
    },
    [spaet, runde],
  )

  async function zurueck(e: Papierkorbeintrag) {
    setArbeitet(e.schluessel)
    setFehler(null)
    const f = await wiederherstellen(e)
    setArbeitet(null)
    if (f) setFehler(f)
    else setRunde((r) => r + 1)
  }

  function ansehen(e: Papierkorbeintrag) {
    if (e.storage_schluessel) setVorschau(e)
    else setFehler('Zu dieser Datei liegt nichts im Speicher.')
  }

  return (
    <>
      {vorschau && (
        <Vorschau
          datei={vorschau}
          unterzeile={`Im Papierkorb seit ${datum(vorschau.geloescht_am)}`}
          schliessen={() => setVorschau(null)}
        />
      )}

      <div className="kopf">
        <div>
          <h1>Papierkorb</h1>
          <p className="unterzeile">
            Gelöschte Dateien liegen im Sammelordner und lassen sich zurückholen –
            in die Akte, aus der sie kamen, oder in den Posteingang.
          </p>
        </div>
        <Suchfeld
          id="papierkorbsuche"
          wert={suche}
          setzen={setSuche}
          platzhalter="Dateiname, Aktenzeichen …"
        />
      </div>

      {fehler && (
        <Tafel>
          <FehlerMeldung text={fehler} />
        </Tafel>
      )}

      <Tafel
        titel="Gelöscht"
        werkzeug={
          eintraege.daten && (
            <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
              {zahl(eintraege.daten.length)} Dateien
            </span>
          )
        }
      >
        {eintraege.laedt ? (
          <Lade was="Papierkorb" />
        ) : eintraege.fehler ? (
          <FehlerMeldung text={eintraege.fehler} erneut={eintraege.neuLaden} />
        ) : (
          <Tabelle
            zeilen={eintraege.daten ?? []}
            schluessel={(e) => `${e.art}-${e.schluessel}`}
            leerTitel="Der Papierkorb ist leer"
            leerText="Gelöschte Dateien erscheinen hier, bis Sie sie endgültig entfernen."
            spalten={[
              {
                kopf: 'Datei',
                zelle: (e) => (
                  <>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ padding: 0, color: 'var(--akzent)', fontWeight: 600 }}
                      onClick={() => void ansehen(e)}
                    >
                      {e.dateiname}
                    </button>
                    {e.fach && (
                      <div style={{ color: 'var(--tinte-schwach)', fontSize: '0.78rem' }}>
                        aus Fach {e.fach}
                      </div>
                    )}
                  </>
                ),
              },
              {
                kopf: 'Kam aus',
                breite: '230px',
                zelle: (e) =>
                  e.akte_id ? (
                    <>
                      <Link
                        to={`/akten/${e.akte_id}`}
                        style={{ fontFamily: 'var(--schrift-fest)', fontSize: '0.8rem' }}
                      >
                        {e.aktenzeichen}
                      </Link>
                      <div style={{ color: 'var(--tinte-schwach)', fontSize: '0.8rem' }}>
                        {e.rubrum}
                      </div>
                    </>
                  ) : (
                    <Marke>Posteingang</Marke>
                  ),
              },
              {
                kopf: 'Größe',
                art: 'zahl',
                breite: '85px',
                zelle: (e) => groesse(e.groesse_bytes),
              },
              {
                kopf: 'Gelöscht',
                art: 'zahl',
                breite: '130px',
                zelle: (e) => (
                  <span title={datum(e.geloescht_am)}>
                    {relativ(e.geloescht_am)}
                    {e.geloescht_durch && (
                      <div style={{ color: 'var(--tinte-schwach)', fontSize: '0.75rem' }}>
                        {e.geloescht_durch}
                      </div>
                    )}
                  </span>
                ),
              },
              {
                kopf: '',
                breite: '190px',
                zelle: (e) => (
                  <span style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ color: 'var(--gut)' }}
                      disabled={arbeitet === e.schluessel}
                      onClick={() => void zurueck(e)}
                    >
                      {arbeitet === e.schluessel ? 'einen Moment …' : 'wiederherstellen'}
                    </button>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ color: 'var(--gefahr)' }}
                      onClick={() => setWeg(e)}
                    >
                      endgültig
                    </button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </Tafel>

      {weg && (
        <LoeschDialog
          titel="Endgültig löschen"
          was={
            <>
              <strong>{weg.dateiname}</strong> wird aus dem Papierkorb entfernt – die
              Datei selbst ebenso wie ihr Eintrag.
              {weg.aktenzeichen && <> Sie gehörte zur Akte {weg.aktenzeichen}.</>}
            </>
          }
          ausfuehren={async () => {
            const f = await endgueltigLoeschen(weg)
            if (!f) {
              setWeg(null)
              setRunde((r) => r + 1)
            }
            return { error: f ? { message: f } : null }
          }}
          schliessen={() => setWeg(null)}
        />
      )}
    </>
  )
}
