import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useStammdaten } from '../lib/stammdaten'
import { Dialog } from '../bausteine/Dialog'
import { KontaktWahl, type KontaktKurz } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Text, nz } from './Felder'
import { KontaktForm } from './KontaktForm'

export function BeteiligtenForm({
  akteId,
  schliessen,
  fertig,
}: {
  akteId: string
  schliessen: () => void
  fertig: () => void
}) {
  const { rollen } = useStammdaten()
  const [kontakt, setKontakt] = useState<KontaktKurz | null>(null)
  const [rolle, setRolle] = useState('')
  const [eigenesAz, setEigenesAz] = useState('')
  const [neuerKontakt, setNeuerKontakt] = useState(false)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!kontakt) return setFehler('Bitte einen Kontakt wählen.')
    if (!rolle) return setFehler('Bitte eine Rolle wählen.')
    setLaeuft(true)
    setFehler(null)
    const { error } = await supabase.from('akte_beteiligung').insert({
      akte_id: akteId,
      kontakt_id: kontakt.id,
      rolle_id: rolle,
      eigenes_az: nz(eigenesAz),
    })
    setLaeuft(false)
    if (error) {
      return setFehler(
        error.message.includes('akte_beteiligung_akte_id_kontakt_id_rolle_id_key')
          ? 'Dieser Kontakt ist in dieser Rolle schon beteiligt.'
          : error.message,
      )
    }
    fertig()
  }

  if (neuerKontakt) {
    return (
      <KontaktForm
        schliessen={() => setNeuerKontakt(false)}
        fertig={async (id) => {
          const { data } = await supabase
            .from('kontakt')
            .select('id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname')
            .eq('id', id)
            .single()
          if (data) setKontakt(data as KontaktKurz)
          setNeuerKontakt(false)
        }}
      />
    )
  }

  return (
    <Dialog
      titel="Beteiligten hinzufügen"
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="betform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : 'Hinzufügen'}
          </button>
        </>
      }
    >
      <form id="betform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <Gruppe eins>
            <div className="feld">
              <span>
                Kontakt<span className="pflicht"> *</span>
              </span>
              <KontaktWahl
                id="betkontakt"
                gewaehlt={kontakt}
                waehlen={setKontakt}
                neuAnlegen={() => setNeuerKontakt(true)}
              />
            </div>
          </Gruppe>

          <div style={{ marginTop: 12 }}>
            <Gruppe>
              <Auswahl
                id="betrolle"
                titel="Rolle"
                pflicht
                wert={rolle}
                setzen={setRolle}
                leerText="— bitte wählen —"
                werte={Object.values(rollen)
                  .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, 'de'))
                  .map((r) => ({ wert: r.id, text: r.bezeichnung }))}
              />
              <Text
                id="beteigaz"
                titel="Eigenes Aktenzeichen"
                wert={eigenesAz}
                setzen={setEigenesAz}
                hinweis="Zeichen der Gegenseite oder des Gerichts"
              />
            </Gruppe>
          </div>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
