import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useStammdaten } from '../lib/stammdaten'
import { useSitzung } from '../anmeldung/Sitzung'
import { Dialog } from '../bausteine/Dialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Haken, Mehrzeilig, Text, nz } from './Felder'

type Termin = {
  id: string
  betreff: string
  beginnt_am: string
  endet_am: string | null
  ganztaegig: boolean
  ort: string | null
  raum: string | null
  notiz: string | null
  privat: boolean
  wahrnehmender_id: string | null
  akte_id: string | null
}

/** timestamptz -> Wert für <input type="datetime-local"> in Ortszeit. */
export function alsLokal(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const alsISO = (lokal: string): string | null => {
  if (!lokal) return null
  const d = new Date(lokal)
  return isNaN(d.getTime()) ? null : d.toISOString()
}

export function TerminForm({
  termin,
  akte,
  schliessen,
  fertig,
}: {
  termin?: Termin
  akte?: { id: string; aktenzeichen: string; rubrum: string | null }
  schliessen: () => void
  fertig: () => void
}) {
  const aendern = !!termin
  const { mitarbeiter } = useStammdaten()
  const { mitarbeiter: ich } = useSitzung()

  const [betreff, setBetreff] = useState(termin?.betreff ?? '')
  const [beginn, setBeginn] = useState(alsLokal(termin?.beginnt_am) || standardBeginn())
  const [ende, setEnde] = useState(alsLokal(termin?.endet_am))
  const [ganztaegig, setGanztaegig] = useState(termin?.ganztaegig ?? false)
  const [ort, setOrt] = useState(termin?.ort ?? '')
  const [raum, setRaum] = useState(termin?.raum ?? '')
  const [notiz, setNotiz] = useState(termin?.notiz ?? '')
  const [privat, setPrivat] = useState(termin?.privat ?? false)
  const [wahrnehmender, setWahrnehmender] = useState(
    termin?.wahrnehmender_id ?? ich?.id ?? '',
  )
  const [gewaehlteAkte, setGewaehlteAkte] = useState(akte ?? null)

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!betreff.trim()) return setFehler('Ein Betreff ist erforderlich.')
    const beginnISO = alsISO(beginn)
    if (!beginnISO) return setFehler('Der Beginn ist erforderlich.')
    const endeISO = alsISO(ende)
    if (endeISO && endeISO < beginnISO) {
      return setFehler('Das Ende liegt vor dem Beginn.')
    }
    // Ein privater Termin ohne Wahrnehmenden wäre für niemanden sichtbar -
    // die Richtlinie termin_lesen verlangt die Übereinstimmung.
    if (privat && !wahrnehmender) {
      return setFehler('Ein privater Termin braucht einen Wahrnehmenden.')
    }

    setLaeuft(true)
    setFehler(null)
    const felder = {
      betreff: betreff.trim(),
      beginnt_am: beginnISO,
      endet_am: endeISO,
      ganztaegig,
      ort: nz(ort),
      raum: nz(raum),
      notiz: nz(notiz),
      privat,
      wahrnehmender_id: nz(wahrnehmender),
      akte_id: gewaehlteAkte?.id ?? null,
    }
    const { error } = aendern
      ? await supabase.from('termin').update(felder).eq('id', termin!.id)
      : await supabase.from('termin').insert(felder)
    setLaeuft(false)
    if (error) return setFehler(error.message)
    fertig()
  }

  return (
    <Dialog
      titel={aendern ? 'Termin bearbeiten' : 'Termin anlegen'}
      unterzeile={akte ? `${akte.aktenzeichen} · ${akte.rubrum ?? ''}` : undefined}
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="terminform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : aendern ? 'Speichern' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="terminform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <Gruppe eins>
            <Text
              id="tbetreff"
              titel="Betreff"
              pflicht
              wert={betreff}
              setzen={setBetreff}
              platzhalter="z. B. Gütetermin AG Musterstadt"
            />
          </Gruppe>
          <div style={{ marginTop: 12 }}>
            <Gruppe>
              <Text
                id="tbeginn"
                titel="Beginn"
                pflicht
                art="datetime-local"
                wert={beginn}
                setzen={setBeginn}
              />
              <Text id="tende" titel="Ende" art="datetime-local" wert={ende} setzen={setEnde} />
            </Gruppe>
          </div>
          <div style={{ marginTop: 10 }}>
            <Haken id="tganz" titel="Ganztägig" wert={ganztaegig} setzen={setGanztaegig} />
          </div>
        </Abschnitt>

        <Abschnitt titel="Ort">
          <Gruppe>
            <Text
              id="tort"
              titel="Ort"
              wert={ort}
              setzen={setOrt}
              platzhalter="Gericht, Kanzlei, Videokonferenz …"
            />
            <Text id="traum" titel="Raum" wert={raum} setzen={setRaum} />
          </Gruppe>
        </Abschnitt>

        <Abschnitt titel="Zuordnung">
          <Gruppe>
            <Auswahl
              id="twahr"
              titel="Wahrnehmender"
              wert={wahrnehmender}
              setzen={setWahrnehmender}
              werte={Object.values(mitarbeiter)
                .filter((m) => m.aktiv)
                .map((m) => ({ wert: m.id, text: `${m.name} (${m.kuerzel})` }))}
            />
            <div className="feld">
              <span>Akte</span>
              <AktenWahl id="takte" gewaehlt={gewaehlteAkte} waehlen={setGewaehlteAkte} />
            </div>
          </Gruppe>
          <div style={{ marginTop: 10 }}>
            <Haken
              id="tprivat"
              titel="Privat – nur für den Wahrnehmenden sichtbar"
              wert={privat}
              setzen={setPrivat}
            />
          </div>
        </Abschnitt>

        <Abschnitt titel="Notiz">
          <Gruppe eins>
            <Mehrzeilig id="tnotiz" titel="Notiz" wert={notiz} setzen={setNotiz} />
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}

/** Vorschlag: nächster voller Stundenanfang. */
function standardBeginn(): string {
  const d = new Date()
  d.setMinutes(0, 0, 0)
  d.setHours(d.getHours() + 1)
  return alsLokal(d.toISOString())
}
