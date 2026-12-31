import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAbfrage, useVerzoegert } from '../lib/abfrage'
import { FehlerMeldung, Lade, Marke, Suchfeld, Tafel } from '../bausteine/Bausteine'
import { Tabelle } from '../bausteine/Tabelle'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Dialog } from '../bausteine/Dialog'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { useSitzung } from '../anmeldung/Sitzung'
import { inPapierkorb } from '../lib/dateien'
import { Vorschau } from '../bausteine/Vorschau'
import { Auswahl, Gruppe, Text, nz } from '../formulare/Felder'
import { datum, groesse, zahl } from '../lib/format'

type Lose = {
  id: string
  dateiname: string
  endung: string | null
  groesse_bytes: number | null
  mime_typ: string | null
  pfad_original: string | null
  vorhanden: boolean
  ist_platzhalter: boolean
  storage_schluessel: string | null
  erstellt_am: string
}

/**
 * Dateien, die zu keiner Akte gehören – der Posteingang der Dokumente.
 * Von hier führen zwei Wege: einer Akte zuordnen oder in den Papierkorb.
 */
export function DokumentPosteingang() {
  const [suche, setSuche] = useState('')
  const spaet = useVerzoegert(suche)
  const [runde, setRunde] = useState(0)
  const [zuordnen, setZuordnen] = useState<Lose | null>(null)
  const [weg, setWeg] = useState<Lose | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [vorschau, setVorschau] = useState<Lose | null>(null)

  const lose = useAbfrage<Lose[]>(
    () => {
      let q = supabase
        .from('dokument_ohne_akte')
        .select('*')
        .order('erstellt_am', { ascending: false })
        .limit(100)
      const t = spaet.trim()
      if (t) q = q.ilike('dateiname', `%${t}%`)
      return q as never
    },
    [spaet, runde],
  )

  function ansehen(d: Lose) {
    if (d.storage_schluessel) setVorschau(d)
    else setFehler(`„${d.dateiname}“ liegt nicht im Speicher.`)
  }

  return (
    <>
      {vorschau && (
        <Vorschau datei={{ ...vorschau, dokument_id: vorschau.id }} schliessen={() => setVorschau(null)} />
      )}

      {fehler && (
        <Tafel>
          <FehlerMeldung text={fehler} />
        </Tafel>
      )}

      <Tafel
        titel="Dateien ohne Akte"
        werkzeug={
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Suchfeld
              id="losesuche"
              wert={suche}
              setzen={setSuche}
              platzhalter="Dateiname …"
              breite="200px"
            />
            {lose.daten && (
              <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
                {zahl(lose.daten.length)}
              </span>
            )}
          </div>
        }
      >
        {lose.laedt ? (
          <Lade was="Dateien" />
        ) : lose.fehler ? (
          <FehlerMeldung text={lose.fehler} erneut={lose.neuLaden} />
        ) : (
          <Tabelle
            zeilen={lose.daten ?? []}
            schluessel={(d) => d.id}
            leerTitel="Alles zugeordnet"
            leerText="Hier stehen Dateien, die noch zu keiner Akte gehören."
            spalten={[
              {
                kopf: 'Datei',
                zelle: (d) => (
                  <>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ padding: 0, color: 'var(--akzent)', fontWeight: 600 }}
                      onClick={() => void ansehen(d)}
                    >
                      {d.dateiname}
                    </button>
                    {d.ist_platzhalter && <> <Marke ton="warn">Platzhalter</Marke></>}
                    {!d.storage_schluessel && d.pfad_original && (
                      <div
                        style={{
                          fontFamily: 'var(--schrift-fest)',
                          fontSize: '0.72rem',
                          color: 'var(--tinte-schwach)',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {d.pfad_original}
                      </div>
                    )}
                  </>
                ),
              },
              {
                kopf: 'Größe',
                art: 'zahl',
                breite: '85px',
                zelle: (d) => groesse(d.groesse_bytes),
              },
              {
                kopf: 'Erfasst',
                art: 'zahl',
                breite: '105px',
                zelle: (d) => datum(d.erstellt_am),
              },
              {
                kopf: '',
                breite: '165px',
                zelle: (d) => (
                  <span style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ color: 'var(--akzent)' }}
                      onClick={() => setZuordnen(d)}
                    >
                      zuordnen
                    </button>
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ color: 'var(--gefahr)' }}
                      onClick={() => setWeg(d)}
                    >
                      löschen
                    </button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </Tafel>

      {zuordnen && (
        <Zuordnen
          dokument={zuordnen}
          schliessen={() => setZuordnen(null)}
          fertig={() => {
            setZuordnen(null)
            setRunde((r) => r + 1)
          }}
        />
      )}

      {weg && (
        <LoeschDialog
          titel="In den Papierkorb"
          was={
            <>
              <strong>{weg.dateiname}</strong> wandert in den Papierkorb.
            </>
          }
          hinweis="Von dort lässt sie sich jederzeit zurückholen."
          knopfText="In den Papierkorb"
          ausfuehren={async () => {
            const f = await inPapierkorb(
              'dokument',
              weg.id,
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
    </>
  )
}

/* --- Einer Akte zuordnen ------------------------------------------------- */

function Zuordnen({
  dokument,
  schliessen,
  fertig,
}: {
  dokument: Lose
  schliessen: () => void
  fertig: () => void
}) {
  const { mitarbeiter: ich } = useSitzung()
  const [akte, setAkte] = useState<{
    id: string
    aktenzeichen: string
    rubrum: string | null
  } | null>(null)
  const [fach, setFach] = useState('')
  const [art, setArt] = useState('Eingangspost')
  const [betreff, setBetreff] = useState(dokument.dateiname)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  const faecher = useAbfrage<{ id: string; name: string }[]>(
    () =>
      akte
        ? (supabase
            .from('aktenordner')
            .select('id, name, sortierung')
            .eq('akte_id', akte.id)
            .is('geloescht_am', null)
            .order('sortierung', { nullsFirst: false }) as never)
        : (Promise.resolve({ data: [], error: null }) as never),
    [akte?.id],
  )

  async function speichern() {
    if (!akte) return setFehler('Bitte eine Akte wählen.')
    setLaeuft(true)
    setFehler(null)

    const { data: vorgang, error: vf } = await supabase
      .from('vorgang')
      .insert({
        akte_id: akte.id,
        ordner_id: nz(fach),
        art: art.trim() || 'Dokument',
        betreff: nz(betreff),
        zeitpunkt: new Date().toISOString(),
        bearbeiter_id: ich?.id ?? null,
        richtung: 'eingang',
      })
      .select('id')
      .single()
    if (vf || !vorgang) {
      setLaeuft(false)
      return setFehler(vf?.message ?? 'Vorgang konnte nicht angelegt werden.')
    }

    // Die Datei zieht aus dem Posteingang in den Aktenordner.
    const { data: ziel } = await supabase.rpc('ablagepfad', {
      p_akte: akte.id,
      p_ordner: nz(fach),
      p_dateiname: dokument.dateiname,
    })
    const zielPfad = (ziel as string | null) ?? null

    if (dokument.storage_schluessel && zielPfad) {
      const { error } = await supabase.storage
        .from('akten')
        .move(dokument.storage_schluessel, zielPfad)
      if (error && !/not found|does not exist/i.test(error.message)) {
        setLaeuft(false)
        return setFehler(error.message)
      }
    }

    const { error: lf } = await supabase.from('vorgang_dokument').insert({
      vorgang_id: vorgang.id,
      dokument_id: dokument.id,
      rolle: 'dokument',
      storage_schluessel: zielPfad,
    })
    if (lf) {
      setLaeuft(false)
      return setFehler(lf.message)
    }
    // Der Pfad gehört jetzt der Zuordnung, nicht mehr dem Dokument.
    await supabase
      .from('dokument')
      .update({ storage_schluessel: null })
      .eq('id', dokument.id)

    setLaeuft(false)
    fertig()
  }

  return (
    <Dialog
      titel="Datei einer Akte zuordnen"
      unterzeile={dokument.dateiname}
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button
            type="button"
            className="knopf haupt"
            disabled={laeuft}
            onClick={() => void speichern()}
          >
            {laeuft ? 'Verschiebt …' : 'Zuordnen'}
          </button>
        </>
      }
    >
      <div className="dialog-koerper">
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}
        <Gruppe>
          <div className="feld">
            <span>
              Akte<span className="pflicht"> *</span>
            </span>
            <AktenWahl id="zuoakte" gewaehlt={akte} waehlen={setAkte} />
          </div>
          <Auswahl
            id="zuofach"
            titel="Fach"
            wert={fach}
            setzen={setFach}
            leerText="— ohne Fach —"
            werte={(faecher.daten ?? []).map((f) => ({ wert: f.id, text: f.name }))}
          />
        </Gruppe>
        <div style={{ marginTop: 12 }}>
          <Gruppe>
            <Auswahl
              id="zuoart"
              titel="Art des Vorgangs"
              wert={art}
              setzen={setArt}
              leerText={null}
              werte={[
                { wert: 'Eingangspost', text: 'Eingangspost' },
                { wert: 'Dokument', text: 'Dokument' },
                { wert: 'Schriftsatz', text: 'Schriftsatz' },
                { wert: 'Gerichtliches Schreiben', text: 'Gerichtliches Schreiben' },
                { wert: 'Rechnung', text: 'Rechnung' },
              ]}
            />
            <Text id="zuobetreff" titel="Betreff" wert={betreff} setzen={setBetreff} />
          </Gruppe>
        </div>
        <p className="hinweis" style={{ fontSize: '0.78rem', marginTop: 10 }}>
          Die Datei wandert dabei aus dem Posteingang in den Ordner der Akte.
        </p>
      </div>
    </Dialog>
  )
}
