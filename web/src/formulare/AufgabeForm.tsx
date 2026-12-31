import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useStammdaten } from '../lib/stammdaten'
import { useSitzung } from '../anmeldung/Sitzung'
import { Dialog } from '../bausteine/Dialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Mehrzeilig, Text, nz } from './Felder'

/**
 * Aufgabe und Wiedervorlage sind dieselbe Tabelle, unterschieden über typ.
 * Getrennt von der Frist, weil hier keine Haftung an einem Datum hängt.
 */
type AkteKurz = { id: string; aktenzeichen: string; rubrum: string | null }

export function AufgabeForm({
  aufgabe,
  vorgabeTyp = 'aufgabe',
  akte,
  schliessen,
  fertig,
}: {
  aufgabe?: Record<string, any>
  vorgabeTyp?: 'aufgabe' | 'wiedervorlage' | 'ablagepruefung'
  akte?: { id: string; aktenzeichen: string; rubrum: string | null }
  schliessen: () => void
  fertig: () => void
}) {
  const aendern = !!aufgabe
  const { mitarbeiter } = useStammdaten()
  const { mitarbeiter: ich } = useSitzung()

  const [typ, setTyp] = useState<string>(aufgabe?.typ ?? vorgabeTyp)
  const [betreff, setBetreff] = useState(aufgabe?.betreff ?? '')
  const [beschreibung, setBeschreibung] = useState(aufgabe?.beschreibung ?? '')
  const [faellig, setFaellig] = useState(aufgabe?.faellig_am ?? '')
  const [erledigt, setErledigt] = useState(aufgabe?.erledigt_am ?? '')
  const [prioritaet, setPrioritaet] = useState(aufgabe?.prioritaet ?? 'normal')
  const [zustaendig, setZustaendig] = useState(aufgabe?.zustaendig_id ?? ich?.id ?? '')
  const [gewaehlteAkte, setGewaehlteAkte] = useState<AkteKurz | null>(
    akte ?? ((aufgabe?.akte as AkteKurz | undefined) ?? null),
  )

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  const was = typ === 'wiedervorlage' ? 'Wiedervorlage' : 'Aufgabe'
  const titel = aendern ? `${was} bearbeiten` : `${was} anlegen`

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!betreff.trim()) return setFehler('Ein Betreff ist erforderlich.')
    setLaeuft(true)
    setFehler(null)
    const felder = {
      typ,
      betreff: betreff.trim(),
      beschreibung: nz(beschreibung),
      faellig_am: nz(faellig),
      prioritaet,
      zustaendig_id: nz(zustaendig),
      akte_id: gewaehlteAkte?.id ?? null,
      ...(aendern ? { erledigt_am: nz(erledigt) } : {}),
    }
    const { error } = aendern
      ? await supabase.from('aufgabe').update(felder).eq('id', aufgabe!.id)
      : await supabase.from('aufgabe').insert(felder)
    setLaeuft(false)
    if (error) return setFehler(error.message)
    fertig()
  }

  return (
    <Dialog
      titel={titel}
      unterzeile={akte ? `${akte.aktenzeichen} · ${akte.rubrum ?? ''}` : undefined}
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="aufgabeform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : aendern ? 'Speichern' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="aufgabeform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <div className="knopfgruppe" style={{ marginBottom: 12 }}>
            {[
              { w: 'aufgabe', t: 'Aufgabe' },
              { w: 'wiedervorlage', t: 'Wiedervorlage' },
              { w: 'ablagepruefung', t: 'Ablageprüfung' },
            ].map((o) => (
              <button key={o.w} type="button" aria-pressed={typ === o.w} onClick={() => setTyp(o.w)}>
                {o.t}
              </button>
            ))}
          </div>

          <Gruppe eins>
            <Text id="abetreff" titel="Betreff" pflicht wert={betreff} setzen={setBetreff} />
          </Gruppe>

          <div style={{ marginTop: 12 }}>
            <Gruppe>
              <Text
                id="afaellig"
                titel="Fällig am"
                art="date"
                wert={faellig}
                setzen={setFaellig}
              />
              <Auswahl
                id="aprio"
                titel="Priorität"
                wert={prioritaet}
                setzen={setPrioritaet}
                leerText={null}
                werte={[
                  { wert: 'niedrig', text: 'niedrig' },
                  { wert: 'normal', text: 'normal' },
                  { wert: 'hoch', text: 'hoch' },
                ]}
              />
              <Auswahl
                id="azust"
                titel="Zuständig"
                wert={zustaendig}
                setzen={setZustaendig}
                werte={Object.values(mitarbeiter)
                  .filter((m) => m.aktiv)
                  .map((m) => ({ wert: m.id, text: `${m.name} (${m.kuerzel})` }))}
              />
            </Gruppe>
          </div>
        </Abschnitt>

        {aendern && (
          <Abschnitt titel="Erledigung">
            <Gruppe>
              <Text
                id="aerl"
                titel="Erledigt am"
                art="date"
                wert={erledigt}
                setzen={setErledigt}
                hinweis="leer lassen, solange die Aufgabe offen ist"
              />
            </Gruppe>
          </Abschnitt>
        )}

        <Abschnitt titel="Akte">
          <Gruppe eins>
            <div className="feld">
              <span>Akte</span>
              <AktenWahl id="aakte" gewaehlt={gewaehlteAkte} waehlen={setGewaehlteAkte} />
              <span className="hinweis">
                Freiwillig – eine Aufgabe darf auch ohne Aktenbezug stehen.
              </span>
            </div>
          </Gruppe>
        </Abschnitt>

        <Abschnitt titel="Beschreibung">
          <Gruppe eins>
            <Mehrzeilig
              id="abeschr"
              titel="Beschreibung"
              wert={beschreibung}
              setzen={setBeschreibung}
            />
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
