import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { useStammdaten } from '../lib/stammdaten'
import { useSitzung } from '../anmeldung/Sitzung'
import { Dialog } from '../bausteine/Dialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Haken, Mehrzeilig, Text, nz } from './Felder'
import { datum, datumZeit } from '../lib/format'

/**
 * Fristen sind von Aufgaben getrennt, weil eine versäumte Notfrist ein
 * Haftungsfall ist und eine versäumte Wiedervorlage nicht. Deshalb hier:
 * Akte ist Pflicht, und die Vorfrist wird von selbst mit angelegt.
 *
 * Das OLG München verlangt bei Rechtsmittelbegründungen eine Vorfrist von
 * etwa einer Woche, und sie muss im Fristenkalender stehen - nicht nur in
 * der Handakte. Deshalb ist der Haken gesetzt, nicht bloß angeboten.
 */
const AKTION: Record<string, string> = {
  angelegt: 'angelegt',
  geaendert: 'geändert',
  gestrichen: 'gestrichen',
  wiederhergestellt: 'zurückgeholt',
}

const FELD: Record<string, string> = {
  faellig_am: 'Fällig',
  beginnt_am: 'Beginn',
  typ: 'Art',
  bezeichnung: 'Bezeichnung',
  beschreibung: 'Beschreibung',
  sachbearbeiter_id: 'Sachbearbeiter',
  erledigt_am: 'Erledigt',
  erledigungsvermerk: 'Vermerk',
  hauptfrist_id: 'Hauptfrist',
}

type Verlaufzeile = {
  id: number
  zeitpunkt: string
  aktion: string
  feld: string | null
  vorher: string | null
  nachher: string | null
  mitarbeiter_id: string | null
}

const ART_TITEL: Record<string, string> = {
  notfrist: 'Notfrist',
  frist: 'Frist',
  vorfrist: 'Vorfrist',
}

type AkteKurz = { id: string; aktenzeichen: string; rubrum: string | null }

export function FristForm({
  frist,
  akte,
  faelligAm,
  schliessen,
  fertig,
}: {
  frist?: Record<string, any>
  /** Vorbelegtes Datum für eine neue Frist. */
  faelligAm?: string
  akte?: { id: string; aktenzeichen: string; rubrum: string | null }
  schliessen: () => void
  fertig: () => void
}) {
  const aendern = !!frist
  const { mitarbeiter } = useStammdaten()
  const { mitarbeiter: ich } = useSitzung()

  const [typ, setTyp] = useState(frist?.typ ?? 'frist')
  const [bezeichnung, setBezeichnung] = useState(frist?.bezeichnung ?? '')
  const [beschreibung, setBeschreibung] = useState(frist?.beschreibung ?? '')
  const [faellig, setFaellig] = useState(frist?.faellig_am ?? faelligAm ?? '')
  const [erledigt, setErledigt] = useState(frist?.erledigt_am ?? '')
  const [vermerk, setVermerk] = useState(frist?.erledigungsvermerk ?? '')
  const [sachbearbeiter, setSachbearbeiter] = useState(
    frist?.sachbearbeiter_id ?? ich?.id ?? '',
  )
  const [mitVorfrist, setMitVorfrist] = useState(!frist)
  const [vorfristTage, setVorfristTage] = useState('7')
  const [gewaehlteAkte, setGewaehlteAkte] = useState<AkteKurz | null>(
    akte ?? ((frist?.akte as AkteKurz | undefined) ?? null),
  )

  const verlauf = useAbfrage<Verlaufzeile[]>(
    () =>
      frist
        ? (supabase
            .from('fristprotokoll')
            .select('id, zeitpunkt, aktion, feld, vorher, nachher, mitarbeiter_id')
            .eq('frist_id', frist.id)
            .order('zeitpunkt', { ascending: false })
            .limit(50) as never)
        : (Promise.resolve({ data: [], error: null }) as never),
    [frist?.id],
  )

  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  const vorfristDatum = (() => {
    if (!faellig || !mitVorfrist) return null
    const d = new Date(faellig + 'T00:00:00')
    d.setDate(d.getDate() - (Number(vorfristTage) || 0))
    return d.toLocaleDateString('sv-SE')
  })()

  async function speichern(e: FormEvent) {
    e.preventDefault()
    if (!gewaehlteAkte) return setFehler('Eine Frist gehört immer zu einer Akte.')
    if (!bezeichnung.trim()) return setFehler('Eine Bezeichnung ist erforderlich.')
    if (!faellig) return setFehler('Das Fristdatum ist erforderlich.')

    setLaeuft(true)
    setFehler(null)

    if (aendern) {
      // Die Zusicherung frist_erledigung_vollstaendig verlangt, dass
      // Erledigungsdatum und Bearbeiter zusammen gesetzt sind.
      const { error } = await supabase
        .from('frist')
        .update({
          typ,
          bezeichnung: bezeichnung.trim(),
          beschreibung: nz(beschreibung),
          faellig_am: faellig,
          sachbearbeiter_id: nz(sachbearbeiter),
          erledigt_am: nz(erledigt),
          erledigt_von: erledigt ? (ich?.id ?? null) : null,
          erledigungsvermerk: erledigt ? nz(vermerk) : null,
        })
        .eq('id', frist!.id)
      setLaeuft(false)
      if (error) return setFehler(error.message)
      fertig()
      return
    }

    const { data, error } = await supabase
      .from('frist')
      .insert({
        akte_id: gewaehlteAkte.id,
        typ,
        bezeichnung: bezeichnung.trim(),
        beschreibung: nz(beschreibung),
        faellig_am: faellig,
        sachbearbeiter_id: nz(sachbearbeiter),
      })
      .select('id')
      .single()

    if (error || !data) {
      setLaeuft(false)
      return setFehler(error?.message ?? 'Unbekannter Fehler')
    }

    // Die Vorfrist zeigt auf die Hauptfrist; ohne diesen Verweis weist die
    // Zusicherung frist_vorfrist_hat_hauptfrist sie zurück.
    if (mitVorfrist && vorfristDatum && typ !== 'vorfrist') {
      const { error: fehlerVor } = await supabase.from('frist').insert({
        akte_id: gewaehlteAkte.id,
        typ: 'vorfrist',
        bezeichnung: `Vorfrist: ${bezeichnung.trim()}`,
        faellig_am: vorfristDatum,
        sachbearbeiter_id: nz(sachbearbeiter),
        hauptfrist_id: data.id,
      })
      if (fehlerVor) {
        setLaeuft(false)
        return setFehler('Die Frist steht, die Vorfrist nicht: ' + fehlerVor.message)
      }
    }

    setLaeuft(false)
    fertig()
  }

  return (
    <Dialog
      titel={aendern ? `${ART_TITEL[typ] ?? 'Frist'} bearbeiten` : 'Frist anlegen'}
      unterzeile={akte ? `${akte.aktenzeichen} · ${akte.rubrum ?? ''}` : undefined}
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button type="submit" form="fristform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Speichert …' : aendern ? 'Speichern' : 'Anlegen'}
          </button>
        </>
      }
    >
      <form id="fristform" className="dialog-koerper" onSubmit={speichern}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <Abschnitt>
          <div className="knopfgruppe" style={{ marginBottom: 12 }}>
            {[
              { w: 'notfrist', t: 'Notfrist' },
              { w: 'frist', t: 'Frist' },
              { w: 'vorfrist', t: 'Vorfrist' },
            ].map((o) => (
              <button
                key={o.w}
                type="button"
                aria-pressed={typ === o.w}
                onClick={() => setTyp(o.w)}
              >
                {o.t}
              </button>
            ))}
          </div>

          <Gruppe eins>
            <Text
              id="fbez"
              titel="Bezeichnung"
              pflicht
              wert={bezeichnung}
              setzen={setBezeichnung}
              platzhalter="z. B. Berufungsbegründung"
            />
          </Gruppe>

          <div style={{ marginTop: 12 }}>
            <Gruppe>
              <Text
                id="ffaellig"
                titel="Fällig am"
                pflicht
                art="date"
                wert={faellig}
                setzen={setFaellig}
              />
              <Auswahl
                id="fsb"
                titel="Sachbearbeiter"
                wert={sachbearbeiter}
                setzen={setSachbearbeiter}
                werte={Object.values(mitarbeiter)
                  .filter((m) => m.aktiv)
                  .map((m) => ({ wert: m.id, text: `${m.name} (${m.kuerzel})` }))}
              />
            </Gruppe>
          </div>
        </Abschnitt>

        <Abschnitt titel="Akte">
          <Gruppe eins>
            <div className="feld">
              <span>
                Akte<span className="pflicht"> *</span>
              </span>
              <AktenWahl id="fakte" gewaehlt={gewaehlteAkte} waehlen={setGewaehlteAkte} />
            </div>
          </Gruppe>
        </Abschnitt>

        {aendern && (
          <Abschnitt titel="Erledigung">
            <Gruppe>
              <Text
                id="ferl"
                titel="Erledigt am"
                art="date"
                wert={erledigt}
                setzen={setErledigt}
                hinweis="leer lassen, solange die Frist offen ist"
              />
              <Text id="fverm" titel="Vermerk" wert={vermerk} setzen={setVermerk} />
            </Gruppe>
          </Abschnitt>
        )}

        {!aendern && typ !== 'vorfrist' && (
          <Abschnitt titel="Vorfrist">
            <Haken
              id="fvor"
              titel="Vorfrist mit anlegen"
              wert={mitVorfrist}
              setzen={setMitVorfrist}
            />
            {mitVorfrist && (
              <div style={{ marginTop: 10 }}>
                <Gruppe>
                  <Text
                    id="fvortage"
                    titel="Tage vorher"
                    art="number"
                    wert={vorfristTage}
                    setzen={setVorfristTage}
                    hinweis={
                      vorfristDatum
                        ? `Vorfrist am ${datum(vorfristDatum)}`
                        : 'Bei Rechtsmittelbegründungen üblich: eine Woche'
                    }
                  />
                </Gruppe>
              </div>
            )}
          </Abschnitt>
        )}

        {aendern && (
          <Abschnitt titel="Verlauf">
            <p className="hinweis" style={{ fontSize: '0.78rem', marginBottom: 8 }}>
              Gestrichene und geänderte Fristen müssen erkennbar und überprüfbar
              bleiben – BGH, Beschluss vom 04.03.2026, XII ZB 338/24.
            </p>
            {verlauf.laedt ? (
              <span style={{ fontSize: '0.82rem', color: 'var(--tinte-schwach)' }}>
                lädt …
              </span>
            ) : (verlauf.daten?.length ?? 0) === 0 ? (
              <span style={{ fontSize: '0.82rem', color: 'var(--tinte-schwach)' }}>
                Seit der Übernahme aus dem Altsystem unverändert.
              </span>
            ) : (
              <ul className="verlauf">
                {verlauf.daten!.map((z) => (
                  <li key={z.id}>
                    <span className="wann">{datumZeit(z.zeitpunkt)}</span>
                    <span className={'aktion ' + z.aktion}>{AKTION[z.aktion] ?? z.aktion}</span>
                    <span>
                      {z.feld && FELD[z.feld] ? FELD[z.feld] + ': ' : ''}
                      {z.vorher && <span className="vorher">{z.vorher}</span>}
                      {z.vorher && z.nachher ? ' → ' : ''}
                      {z.nachher}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Abschnitt>
        )}

        <Abschnitt titel="Beschreibung">
          <Gruppe eins>
            <Mehrzeilig
              id="fbeschr"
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
