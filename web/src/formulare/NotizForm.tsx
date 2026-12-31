import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useSitzung } from '../anmeldung/Sitzung'
import { Dialog } from '../bausteine/Dialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Mehrzeilig, Text, nz } from './Felder'

/**
 * Eine Notiz ist ein Vorgang in der Aktengeschichte, kein eigener Typ.
 * Sie landet im Fach "Notizen" der Akte, damit sie dort wiederzufinden
 * ist, wo Altsystem sie erwartet hätte.
 */
export function NotizForm({
  akte,
  schliessen,
  fertig,
}: {
  akte?: { id: string; aktenzeichen: string; rubrum: string | null }
  schliessen: () => void
  fertig: () => void
}) {
  const { mitarbeiter: ich } = useSitzung()
  const [art, setArt] = useState('Aktennotiz')
  const [betreff, setBetreff] = useState('')
  const [text, setText] = useState('')
  const [richtung, setRichtung] = useState('intern')
  const [wichtig, setWichtig] = useState(false)
  const [gewaehlteAkte, setGewaehlteAkte] = useState(akte ?? null)

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!gewaehlteAkte) return setFehler('Eine Notiz gehört zu einer Akte.')
    if (!text.trim() && !betreff.trim()) {
      return setFehler('Betreff oder Text müssen ausgefüllt sein.')
    }
    setLaeuft(true)
    setFehler(null)

    // Das passende Fach suchen; fehlt es, bleibt der Vorgang ohne Ordner.
    const { data: fach } = await supabase
      .from('aktenordner')
      .select('id')
      .eq('akte_id', gewaehlteAkte.id)
      .eq('name', art === 'Telefonvermerk' ? 'Notizen' : 'Notizen')
      .maybeSingle()

    const { error } = await supabase.from('vorgang').insert({
      akte_id: gewaehlteAkte.id,
      ordner_id: fach?.id ?? null,
      art,
      betreff: nz(betreff),
      notiz_text: nz(text),
      zeitpunkt: new Date().toISOString(),
      bearbeiter_id: ich?.id ?? null,
      richtung,
      wichtig,
    })
    setLaeuft(false)
    if (error) return setFehler(error.message)
    fertig()
  }

  return (
    <Dialog
      titel="Notiz anlegen"
      unterzeile={akte ? `${akte.aktenzeichen} · ${akte.rubrum ?? ''}` : undefined}
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="notizform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="notizform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <Gruppe>
            <Auswahl
              id="nart"
              titel="Art"
              wert={art}
              setzen={setArt}
              leerText={null}
              werte={[
                { wert: 'Aktennotiz', text: 'Aktennotiz' },
                { wert: 'Telefonvermerk', text: 'Telefonvermerk' },
                { wert: 'Besprechungsnotiz', text: 'Besprechungsnotiz' },
                { wert: 'Eingangspost', text: 'Eingangspost' },
                { wert: 'Ausgangspost', text: 'Ausgangspost' },
              ]}
            />
            <Auswahl
              id="nricht"
              titel="Richtung"
              wert={richtung}
              setzen={setRichtung}
              leerText={null}
              werte={[
                { wert: 'intern', text: 'intern' },
                { wert: 'eingang', text: 'Eingang' },
                { wert: 'ausgang', text: 'Ausgang' },
              ]}
            />
          </Gruppe>
          <div style={{ marginTop: 12 }}>
            <Gruppe eins>
              <Text id="nbetreff" titel="Betreff" wert={betreff} setzen={setBetreff} />
            </Gruppe>
          </div>
          <div style={{ marginTop: 12 }}>
            <Gruppe eins>
              <Mehrzeilig id="ntext" titel="Text" wert={text} setzen={setText} zeilen={6} />
            </Gruppe>
          </div>
          <div style={{ marginTop: 10 }}>
            <label className="feld kasten" htmlFor="nwichtig">
              <input
                id="nwichtig"
                type="checkbox"
                checked={wichtig}
                onChange={(e) => setWichtig(e.target.checked)}
              />
              <span>Als wichtig kennzeichnen</span>
            </label>
          </div>
        </Abschnitt>

        <Abschnitt titel="Akte">
          <Gruppe eins>
            <div className="feld">
              <span>
                Akte<span className="pflicht"> *</span>
              </span>
              <AktenWahl id="nakte" gewaehlt={gewaehlteAkte} waehlen={setGewaehlteAkte} />
            </div>
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
