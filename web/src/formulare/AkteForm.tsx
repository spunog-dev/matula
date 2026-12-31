import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useStammdaten } from '../lib/stammdaten'
import { Dialog } from '../bausteine/Dialog'
import { KontaktWahl, type KontaktKurz } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Haken, Mehrzeilig, Text, nz, nzZahl } from './Felder'
import { STATUS_TEXT } from '../seiten/Uebersicht'

type Akte = {
  id: string
  aktenzeichen: string
  nummer: number
  jahr: number
  altzeichen: string | null
  rubrum: string | null
  art: string
  status: string
  referat_id: string | null
  sachbearbeiter_id: string | null
  gegenstand: string | null
  streitwert: string | null
  stundensatz: string | null
  notizen: string | null
  abgelegt_am: string | null
  ohne_abrechnung: boolean
  abrechnung_hinweis: string | null
}

export function AkteForm({
  akte,
  schliessen,
  fertig,
}: {
  akte?: Akte
  schliessen: () => void
  fertig: (id: string) => void
}) {
  const aendern = !!akte
  const { referate, mitarbeiter } = useStammdaten()

  const [aktenzeichen, setAktenzeichen] = useState(akte?.aktenzeichen ?? '')
  const [rubrum, setRubrum] = useState(akte?.rubrum ?? '')
  const [art, setArt] = useState(akte?.art ?? 'mandat')
  const [status, setStatus] = useState(akte?.status ?? 'neu')
  const [referat, setReferat] = useState(akte?.referat_id ?? '')
  const [sachbearbeiter, setSachbearbeiter] = useState(akte?.sachbearbeiter_id ?? '')
  const [gegenstand, setGegenstand] = useState(akte?.gegenstand ?? '')
  const [streitwert, setStreitwert] = useState(akte?.streitwert ?? '')
  const [stundensatz, setStundensatz] = useState(akte?.stundensatz ?? '')
  const [notizen, setNotizen] = useState(akte?.notizen ?? '')
  const [ohneAbrechnung, setOhneAbrechnung] = useState(akte?.ohne_abrechnung ?? false)
  const [abrechnungHinweis, setAbrechnungHinweis] = useState(
    akte?.abrechnung_hinweis ?? '',
  )
  const [mandant, setMandant] = useState<KontaktKurz | null>(null)
  const [gegner, setGegner] = useState<KontaktKurz | null>(null)

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  // Beim Anlegen das nächste freie Aktenzeichen vorschlagen. Verbindlich
  // vergeben wird es erst beim Speichern - zwei offene Masken schlagen
  // also dasselbe vor, und die zweite läuft in den UNIQUE-Fehler. Das ist
  // ehrlicher als eine Nummer zu verbrennen, die nie benutzt wird.
  useEffect(() => {
    if (aendern) return
    supabase.rpc('naechstes_aktenzeichen').then(({ data }) => {
      if (typeof data === 'string') setAktenzeichen(data)
    })
  }, [aendern])

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!rubrum.trim()) {
      setFehler('Das Rubrum ist erforderlich.')
      return
    }
    setLaeuft(true)
    setFehler(null)

    const felder: Record<string, unknown> = {
      aktenzeichen: aktenzeichen.trim(),
      rubrum: nz(rubrum),
      art,
      referat_id: nz(referat),
      sachbearbeiter_id: nz(sachbearbeiter),
      gegenstand: nz(gegenstand),
      streitwert: nzZahl(streitwert),
      stundensatz: nzZahl(stundensatz),
      notizen: nz(notizen),
      ohne_abrechnung: ohneAbrechnung,
      abrechnung_hinweis: ohneAbrechnung ? nz(abrechnungHinweis) : null,
    }

    if (aendern) {
      // Die Zusicherung akte_status_passt_zur_ablage verlangt, dass Stand
      // und Ablagedatum zusammenpassen.
      felder.status = status
      if (status === 'abgelegt' && !akte!.abgelegt_am) {
        felder.abgelegt_am = new Date().toLocaleDateString('sv-SE')
      } else if (status !== 'abgelegt' && akte!.abgelegt_am) {
        felder.abgelegt_am = null
      }
      const { error } = await supabase.from('akte').update(felder).eq('id', akte!.id)
      setLaeuft(false)
      if (error) return setFehler(lesbar(error.message))
      fertig(akte!.id)
      return
    }

    felder.angelegt_am = new Date().toLocaleDateString('sv-SE')
    felder.status = 'neu'
    const { data, error } = await supabase
      .from('akte')
      .insert(felder)
      .select('id')
      .single()

    if (error || !data) {
      setLaeuft(false)
      return setFehler(lesbar(error?.message ?? 'Unbekannter Fehler'))
    }

    // Beteiligte mitgeben, soweit angegeben.
    const zuordnen: { kontakt: KontaktKurz; rolle: string }[] = []
    if (mandant) zuordnen.push({ kontakt: mandant, rolle: 'Mandant' })
    if (gegner) zuordnen.push({ kontakt: gegner, rolle: 'Gegner' })

    if (zuordnen.length) {
      const { data: rollen } = await supabase
        .from('beteiligungsrolle')
        .select('id, bezeichnung')
        .in('bezeichnung', zuordnen.map((z) => z.rolle))
      const nachName = Object.fromEntries(
        (rollen ?? []).map((r: { id: string; bezeichnung: string }) => [r.bezeichnung, r.id]),
      )
      const zeilen = zuordnen
        .filter((z) => nachName[z.rolle])
        .map((z, i) => ({
          akte_id: data.id,
          kontakt_id: z.kontakt.id,
          rolle_id: nachName[z.rolle],
          rang: i + 1,
        }))
      if (zeilen.length) await supabase.from('akte_beteiligung').insert(zeilen)
    }

    setLaeuft(false)
    fertig(data.id)
  }

  return (
    <Dialog
      titel={aendern ? 'Akte bearbeiten' : 'Akte anlegen'}
      unterzeile={aendern ? akte!.aktenzeichen : 'Pflicht ist allein das Rubrum.'}
      breite="breit"
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="akteform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : aendern ? 'Speichern' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="akteform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <Gruppe>
            <Text
              id="az"
              titel="Aufschrift"
              wert={aktenzeichen}
              setzen={setAktenzeichen}
              hinweis={
                aendern
                  ? `Feste Kurzfassung: ${akte!.nummer}/${String(akte!.jahr % 100).padStart(2, '0')}`
                  : 'Vorschlag, änderbar. Nummer und Jahrgang stehen danach fest.'
              }
            />
            <Auswahl
              id="art"
              titel="Art"
              wert={art}
              setzen={setArt}
              leerText={null}
              werte={[
                { wert: 'mandat', text: 'Mandat' },
                { wert: 'generalakte', text: 'Generalakte' },
                { wert: 'intern', text: 'Intern' },
              ]}
            />
          </Gruppe>
          <div style={{ marginTop: 12 }}>
            <Gruppe eins>
              <Text id="rubrum" titel="Rubrum" pflicht wert={rubrum} setzen={setRubrum} />
            </Gruppe>
          </div>
          <div style={{ marginTop: 12 }}>
            <Gruppe eins>
              <Text
                id="gegenstand"
                titel="Gegenstand"
                wert={gegenstand}
                setzen={setGegenstand}
                platzhalter="z. B. Verkehrsunfall vom 01.05.2026"
              />
            </Gruppe>
          </div>
        </Abschnitt>

        <Abschnitt titel="Zuständigkeit">
          <Gruppe>
            <Auswahl
              id="referat"
              titel="Referat"
              wert={referat}
              setzen={setReferat}
              werte={Object.values(referate)
                .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, 'de'))
                .map((r) => ({ wert: r.id, text: r.bezeichnung }))}
            />
            <Auswahl
              id="sb"
              titel="Sachbearbeiter"
              wert={sachbearbeiter}
              setzen={setSachbearbeiter}
              werte={Object.values(mitarbeiter)
                .filter((m) => m.aktiv)
                .map((m) => ({ wert: m.id, text: `${m.name} (${m.kuerzel})` }))}
            />
            {aendern && (
              <Auswahl
                id="status"
                titel="Bearbeitungsstand"
                wert={status}
                setzen={setStatus}
                leerText={null}
                werte={Object.entries(STATUS_TEXT)
                  // "abzurechnen" passt nicht zu einer Akte, die gar nicht
                  // abgerechnet wird - die Datenbank weist das auch ab.
                  .filter(([w]) => !(ohneAbrechnung && w === 'abzurechnen'))
                  // Abgelegt wird ueber den Ablagevorgang, nicht hier:
                  // dort werden Nummer, Archivbox und Aufbewahrung gesetzt
                  // und die offenen Fristen geprueft.
                  .filter(([w]) => w !== 'abgelegt' || status === 'abgelegt')
                  .map(([w, t]) => ({ wert: w, text: t }))}
                hinweis={
                  status === 'abgelegt'
                    ? undefined
                    : 'Ablegen über den eigenen Vorgang in der Akte'
                }
              />
            )}
          </Gruppe>
        </Abschnitt>

        {!aendern && (
          <Abschnitt titel="Beteiligte">
            <Gruppe>
              <div className="feld">
                <span>Mandant</span>
                <KontaktWahl id="mandantwahl" gewaehlt={mandant} waehlen={setMandant} />
              </div>
              <div className="feld">
                <span>Gegner</span>
                <KontaktWahl id="gegnerwahl" gewaehlt={gegner} waehlen={setGegner} />
              </div>
            </Gruppe>
            <p className="hinweis" style={{ marginTop: 8, fontSize: '0.78rem' }}>
              Beides freiwillig. Weitere Beteiligte – Gericht, Versicherung, Gegenanwalt –
              tragen Sie in der Akte nach.
            </p>
          </Abschnitt>
        )}

        <Abschnitt titel="Wert und Vergütung">
          <Haken
            id="ohneabr"
            titel="Diese Akte wird nicht abgerechnet"
            wert={ohneAbrechnung}
            setzen={(b) => {
              setOhneAbrechnung(b)
              if (b && status === 'abzurechnen') setStatus('in_bearbeitung')
            }}
          />
          {ohneAbrechnung && (
            <div style={{ marginTop: 10, marginBottom: 14 }}>
              <Gruppe eins>
                <Text
                  id="abrhinweis"
                  titel="Grund"
                  wert={abrechnungHinweis}
                  setzen={setAbrechnungHinweis}
                  platzhalter="Beratungshilfe, PKH, Pauschale, Gefälligkeit …"
                />
              </Gruppe>
            </div>
          )}
          <Gruppe>
            <Text
              id="streitwert"
              titel="Streitwert"
              art="number"
              wert={streitwert}
              setzen={setStreitwert}
              hinweis="in Euro"
            />
            <Text
              id="stundensatz"
              titel="Stundensatz"
              art="number"
              wert={stundensatz}
              setzen={setStundensatz}
              hinweis="in Euro"
            />
          </Gruppe>
        </Abschnitt>

        <Abschnitt titel="Notizen">
          <Gruppe eins>
            <Mehrzeilig id="notizen" titel="Interne Notiz" wert={notizen} setzen={setNotizen} />
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}

function lesbar(m: string): string {
  if (m.includes('akte_aktenzeichen_key')) {
    return 'Dieses Aktenzeichen ist schon vergeben. Bitte ein anderes wählen.'
  }
  if (m.includes('akte_status_passt_zur_ablage')) {
    return 'Bearbeitungsstand und Ablagedatum passen nicht zusammen.'
  }
  return m
}
