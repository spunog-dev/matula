import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Dialog } from '../bausteine/Dialog'
import { Abschnitt, Auswahl, Gruppe, Mehrzeilig, Text, nz } from './Felder'

type Kontakt = {
  id: string
  typ: 'natuerliche_person' | 'organisation'
  anrede: string | null
  titel: string | null
  vorname: string | null
  nachname: string | null
  geburtsdatum: string | null
  firmenname: string | null
  rechtsform: string | null
  registergericht: string | null
  registernummer: string | null
  suchname: string | null
  notizen: string | null
}

export function KontaktForm({
  kontakt,
  schliessen,
  fertig,
}: {
  kontakt?: Kontakt
  schliessen: () => void
  fertig: (id: string) => void
}) {
  const aendern = !!kontakt
  const [typ, setTyp] = useState<string>(kontakt?.typ ?? 'natuerliche_person')
  const [anrede, setAnrede] = useState(kontakt?.anrede ?? '')
  const [titel, setTitel] = useState(kontakt?.titel ?? '')
  const [vorname, setVorname] = useState(kontakt?.vorname ?? '')
  const [nachname, setNachname] = useState(kontakt?.nachname ?? '')
  const [geburtsdatum, setGeburtsdatum] = useState(kontakt?.geburtsdatum ?? '')
  const [firmenname, setFirmenname] = useState(kontakt?.firmenname ?? '')
  const [rechtsform, setRechtsform] = useState(kontakt?.rechtsform ?? '')
  const [registergericht, setRegistergericht] = useState(kontakt?.registergericht ?? '')
  const [registernummer, setRegisternummer] = useState(kontakt?.registernummer ?? '')
  const [notizen, setNotizen] = useState(kontakt?.notizen ?? '')

  // Anschrift und Kontaktwege nur beim Anlegen; beim Ändern haben sie
  // eigene Zeilen in der Datenbank und werden am Kontakt gepflegt.
  const [strasse, setStrasse] = useState('')
  const [plz, setPlz] = useState('')
  const [ort, setOrt] = useState('')
  const [email, setEmail] = useState('')
  const [telefon, setTelefon] = useState('')

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  const istFirma = typ === 'organisation'

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (istFirma ? !firmenname.trim() : !nachname.trim()) {
      setFehler(istFirma ? 'Der Firmenname ist erforderlich.' : 'Der Nachname ist erforderlich.')
      return
    }
    setLaeuft(true)
    setFehler(null)

    // Die Zusicherung kontakt_felder_passend verlangt, dass eine
    // natürliche Person keine Firmenangaben trägt.
    const felder: Record<string, unknown> = {
      typ,
      anrede: nz(anrede),
      titel: nz(titel),
      vorname: istFirma ? null : nz(vorname),
      nachname: istFirma ? null : nz(nachname),
      geburtsdatum: istFirma ? null : nz(geburtsdatum),
      firmenname: istFirma ? nz(firmenname) : null,
      rechtsform: istFirma ? nz(rechtsform) : null,
      registergericht: istFirma ? nz(registergericht) : null,
      registernummer: istFirma ? nz(registernummer) : null,
      suchname: istFirma ? nz(firmenname) : nz(nachname),
      notizen: nz(notizen),
    }

    if (aendern) {
      const { error } = await supabase.from('kontakt').update(felder).eq('id', kontakt!.id)
      setLaeuft(false)
      if (error) return setFehler(error.message)
      fertig(kontakt!.id)
      return
    }

    const { data, error } = await supabase
      .from('kontakt')
      .insert(felder)
      .select('id')
      .single()
    if (error || !data) {
      setLaeuft(false)
      return setFehler(error?.message ?? 'Unbekannter Fehler')
    }

    if (strasse.trim() || plz.trim() || ort.trim()) {
      await supabase.from('anschrift').insert({
        kontakt_id: data.id,
        strasse: nz(strasse),
        plz: nz(plz),
        ort: nz(ort),
        land: 'DE',
        ist_standard: true,
      })
    }
    const wege = [
      email.trim() && { typ: 'email', wert: email.trim() },
      telefon.trim() && { typ: 'telefon', wert: telefon.trim() },
    ].filter(Boolean) as { typ: string; wert: string }[]
    if (wege.length) {
      await supabase.from('kontaktweg').insert(
        wege.map((w, i) => ({ kontakt_id: data.id, ...w, ist_standard: i === 0 })),
      )
    }

    setLaeuft(false)
    fertig(data.id)
  }

  return (
    <Dialog
      titel={aendern ? 'Kontakt bearbeiten' : 'Kontakt anlegen'}
      breite="breit"
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="kontaktform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : aendern ? 'Speichern' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="kontaktform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <div className="knopfgruppe" style={{ marginBottom: 12 }}>
            <button
              type="button"
              aria-pressed={!istFirma}
              onClick={() => setTyp('natuerliche_person')}
            >
              Person
            </button>
            <button
              type="button"
              aria-pressed={istFirma}
              onClick={() => setTyp('organisation')}
            >
              Organisation
            </button>
          </div>

          {istFirma ? (
            <Gruppe>
              <Text
                id="firma"
                titel="Firmenname"
                pflicht
                wert={firmenname}
                setzen={setFirmenname}
              />
              <Text
                id="rechtsform"
                titel="Rechtsform"
                wert={rechtsform}
                setzen={setRechtsform}
                platzhalter="GmbH, AG, e. V. …"
              />
              <Text
                id="reggericht"
                titel="Registergericht"
                wert={registergericht}
                setzen={setRegistergericht}
              />
              <Text
                id="regnummer"
                titel="Registernummer"
                wert={registernummer}
                setzen={setRegisternummer}
              />
            </Gruppe>
          ) : (
            <Gruppe>
              <Auswahl
                id="anrede"
                titel="Anrede"
                wert={anrede}
                setzen={setAnrede}
                werte={[
                  { wert: 'Herr', text: 'Herr' },
                  { wert: 'Frau', text: 'Frau' },
                ]}
              />
              <Text id="titel" titel="Titel" wert={titel} setzen={setTitel} platzhalter="Dr." />
              <Text id="vorname" titel="Vorname" wert={vorname} setzen={setVorname} />
              <Text id="nachname" titel="Nachname" pflicht wert={nachname} setzen={setNachname} />
              <Text
                id="geburt"
                titel="Geburtsdatum"
                art="date"
                wert={geburtsdatum}
                setzen={setGeburtsdatum}
              />
            </Gruppe>
          )}
        </Abschnitt>

        {!aendern && (
          <>
            <Abschnitt titel="Anschrift">
              <Gruppe>
                <Text id="strasse" titel="Straße und Hausnummer" wert={strasse} setzen={setStrasse} />
                <Text id="plz" titel="PLZ" wert={plz} setzen={setPlz} />
                <Text id="ort" titel="Ort" wert={ort} setzen={setOrt} />
              </Gruppe>
            </Abschnitt>

            <Abschnitt titel="Erreichbarkeit">
              <Gruppe>
                <Text id="email" titel="E-Mail" art="email" wert={email} setzen={setEmail} />
                <Text id="telefon" titel="Telefon" art="tel" wert={telefon} setzen={setTelefon} />
              </Gruppe>
            </Abschnitt>
          </>
        )}

        <Abschnitt titel="Notizen">
          <Gruppe eins>
            <Mehrzeilig id="knotiz" titel="Interne Notiz" wert={notizen} setzen={setNotizen} />
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
