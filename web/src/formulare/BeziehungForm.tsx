import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Dialog } from '../bausteine/Dialog'
import { KontaktWahl, type KontaktKurz } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Text, nz } from './Felder'
import { KontaktForm } from './KontaktForm'
import { kontaktname } from '../lib/format'

const POSITIONEN = [
  'Geschäftsführer',
  'Geschäftsführerin',
  'Vorstand',
  'Vorstandsvorsitzender',
  'Aufsichtsratsvorsitzender',
  'Inhaber',
  'Partner',
  'Rechtsanwalt',
  'Rechtsanwältin',
  'Ansprechpartner',
  'Kontaktperson',
  'Prokurist',
  'Sachbearbeiter',
  'gesetzlicher Vertreter',
]

/**
 * Eine dauerhafte Zugehörigkeit zwischen zwei Kontakten – der Anwalt zu
 * seiner Kanzlei, die Geschäftsführerin zu ihrer GmbH.
 *
 * Getrennt von der Rolle in einer Akte: Wer Geschäftsführer einer Firma
 * ist, kann in einer bestimmten Akte trotzdem als Zeuge auftreten.
 */
export function BeziehungForm({
  kontakt,
  seite,
  schliessen,
  fertig,
}: {
  /** Der Kontakt, von dem aus die Beziehung angelegt wird. */
  kontakt: { id: string; typ: string }
  /** 'person': wir suchen die Organisation. 'organisation': wir suchen die Person. */
  seite: 'person' | 'organisation'
  schliessen: () => void
  fertig: () => void
}) {
  const [gegenueber, setGegenueber] = useState<KontaktKurz | null>(null)
  const [position, setPosition] = useState('')
  const [eigene, setEigene] = useState('')
  const [abteilung, setAbteilung] = useState('')
  const [von, setVon] = useState('')
  const [bis, setBis] = useState('')
  const [neuerKontakt, setNeuerKontakt] = useState(false)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!gegenueber) {
      return setFehler(
        seite === 'person'
          ? 'Bitte die Organisation wählen.'
          : 'Bitte die Person wählen.',
      )
    }
    setLaeuft(true)
    setFehler(null)
    const { error } = await supabase.from('kontaktbeziehung').insert({
      person_id: seite === 'person' ? kontakt.id : gegenueber.id,
      organisation_id: seite === 'person' ? gegenueber.id : kontakt.id,
      position: nz(position === '__eigen' ? eigene : position),
      abteilung: nz(abteilung),
      von: nz(von),
      bis: nz(bis),
    })
    setLaeuft(false)
    if (error) {
      return setFehler(
        error.message.includes('kontaktbeziehung_person_id_organisation_id_position_key')
          ? 'Diese Zugehörigkeit gibt es in dieser Position schon.'
          : error.message.includes('kontaktbeziehung_nicht_selbst')
            ? 'Ein Kontakt kann nicht zu sich selbst gehören.'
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
          if (data) setGegenueber(data as KontaktKurz)
          setNeuerKontakt(false)
        }}
      />
    )
  }

  return (
    <Dialog
      titel={seite === 'person' ? 'Zugehörigkeit eintragen' : 'Person hinzufügen'}
      unterzeile={
        seite === 'person'
          ? 'Zu welcher Kanzlei, Firma oder Behörde gehört dieser Kontakt?'
          : 'Wer gehört zu dieser Organisation?'
      }
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="bezform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : 'Eintragen'}
          </button>
        </>
      }
    >
      <form id="bezform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <Gruppe eins>
            <div className="feld">
              <span>
                {seite === 'person' ? 'Organisation' : 'Person'}
                <span className="pflicht"> *</span>
              </span>
              <KontaktWahl
                id="bezgegen"
                gewaehlt={gegenueber}
                waehlen={setGegenueber}
                neuAnlegen={() => setNeuerKontakt(true)}
              />
            </div>
          </Gruppe>

          <div style={{ marginTop: 12 }}>
            <Gruppe>
              <Auswahl
                id="bezpos"
                titel="Position"
                wert={position}
                setzen={setPosition}
                leerText="— ohne Angabe —"
                werte={[
                  ...POSITIONEN.map((x) => ({ wert: x, text: x })),
                  { wert: '__eigen', text: 'andere …' },
                ]}
              />
              <Text id="bezabt" titel="Abteilung" wert={abteilung} setzen={setAbteilung} />
            </Gruppe>
          </div>

          {position === '__eigen' && (
            <div style={{ marginTop: 12 }}>
              <Gruppe eins>
                <Text id="bezeigen" titel="Position" wert={eigene} setzen={setEigene} />
              </Gruppe>
            </div>
          )}
        </Abschnitt>

        <Abschnitt titel="Zeitraum">
          <Gruppe>
            <Text id="bezvon" titel="Seit" art="date" wert={von} setzen={setVon} />
            <Text
              id="bezbis"
              titel="Ausgeschieden am"
              art="date"
              wert={bis}
              setzen={setBis}
              hinweis="leer lassen, solange die Zugehörigkeit besteht"
            />
          </Gruppe>
        </Abschnitt>
      </form>
    </Dialog>
  )
}

/** Anzeigename für die Gegenseite einer Beziehung. */
export function beziehungName(z: Record<string, any>, seite: 'person' | 'org'): string {
  return seite === 'person'
    ? kontaktname({
        typ: z.person_typ,
        titel: z.person_titel,
        vorname: z.person_vorname,
        nachname: z.person_nachname,
        firmenname: z.person_firmenname,
        suchname: z.person_suchname,
      })
    : kontaktname({
        firmenname: z.org_firmenname,
        rechtsform: z.org_rechtsform,
        nachname: z.org_nachname,
        suchname: z.org_suchname,
      })
}
