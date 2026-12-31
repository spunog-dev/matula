import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useSitzung } from '../anmeldung/Sitzung'
import { istSchnell } from '../lib/pruefsumme'
import { Dialog } from '../bausteine/Dialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Abschnitt, Auswahl, Gruppe, Text, nz } from './Felder'
import { groesse } from '../lib/format'
import { dateiAblegen } from '../lib/dateien'

type AkteKurz = { id: string; aktenzeichen: string; rubrum: string | null }
type Stand = 'offen' | 'rechnet' | 'laedt' | 'fertig' | 'vorhanden' | 'fehler'
type Posten = { datei: File; stand: Stand; sha?: string; meldung?: string }

const GRENZE = 50 * 1024 * 1024 // FILE_SIZE_LIMIT des Dateispeichers

/**
 * Dateien in eine Akte legen.
 *
 *
 * Mehrere Dateien auf einmal ergeben EINEN Vorgang: die erste ist das
 * Dokument, die weiteren sind seine Anlagen. Das bildet ab, wie Post
 * tatsächlich ankommt.
 */
export function DokumentForm({
  akte,
  ordnerId,
  schliessen,
  fertig,
}: {
  akte?: AkteKurz
  ordnerId?: string | null
  schliessen: () => void
  fertig: () => void
}) {
  const { mitarbeiter: ich } = useSitzung()
  const [gewaehlteAkte, setGewaehlteAkte] = useState<AkteKurz | null>(akte ?? null)
  const [posten, setPosten] = useState<Posten[]>([])
  const [fach, setFach] = useState(ordnerId ?? '')
  const [faecher, setFaecher] = useState<{ id: string; name: string }[]>([])
  const [art, setArt] = useState('Dokument')
  const [betreff, setBetreff] = useState('')
  const [richtung, setRichtung] = useState('eingang')
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ueber, setUeber] = useState(false)
  const feld = useRef<HTMLInputElement>(null)

  // Fächer der gewählten Akte nachladen
  useEffect(() => {
    if (!gewaehlteAkte) {
      setFaecher([])
      return
    }
    let verworfen = false
    supabase
      .from('aktenordner')
      .select('id, name, sortierung')
      .eq('akte_id', gewaehlteAkte.id)
      .is('geloescht_am', null)
      .order('sortierung', { nullsFirst: false })
      .then(({ data }) => {
        if (verworfen) return
        const liste = (data ?? []) as { id: string; name: string }[]
        setFaecher(liste)
        setFach((f) => f || liste.find((x) => x.name === 'Dokumente')?.id || '')
      })
    return () => {
      verworfen = true
    }
  }, [gewaehlteAkte])

  function dateienNehmen(liste: FileList | null) {
    if (!liste?.length) return
    const neu = [...liste].map((datei) => ({
      datei,
      stand: (datei.size > GRENZE ? 'fehler' : 'offen') as Stand,
      meldung: datei.size > GRENZE ? `über ${groesse(GRENZE)}` : undefined,
    }))
    setPosten((p) => [...p, ...neu])
    if (!betreff && neu[0]) setBetreff(neu[0].datei.name)
  }

  function fallenlassen(e: DragEvent) {
    e.preventDefault()
    setUeber(false)
    dateienNehmen(e.dataTransfer.files)
  }

  async function hochladen(e: FormEvent) {
    e.preventDefault()
    if (!gewaehlteAkte) return setFehler('Bitte eine Akte wählen.')
    const zuTun = posten.filter((p) => p.stand !== 'fehler')
    if (!zuTun.length) return setFehler('Keine Datei gewählt.')

    setLaeuft(true)
    setFehler(null)

    // Der Vorgang zuerst: die Dateien hängen an ihm, und ihr Ablageort
    // ergibt sich aus Akte und Fach.
    const { data: vorgang, error: vorgangFehler } = await supabase
      .from('vorgang')
      .insert({
        akte_id: gewaehlteAkte.id,
        ordner_id: nz(fach),
        art: art.trim() || 'Dokument',
        betreff: nz(betreff),
        zeitpunkt: new Date().toISOString(),
        bearbeiter_id: ich?.id ?? null,
        richtung,
      })
      .select('id')
      .single()

    if (vorgangFehler || !vorgang) {
      setLaeuft(false)
      return setFehler(vorgangFehler?.message ?? 'Vorgang konnte nicht angelegt werden.')
    }

    let erste = true
    let gelungen = 0

    for (let i = 0; i < posten.length; i++) {
      const p = posten[i]
      if (p.stand === 'fehler') continue
      const setzen = (st: Stand, m?: string) =>
        setPosten((alt) => alt.map((x, j) => (j === i ? { ...x, stand: st, meldung: m } : x)))

      try {
        const { war_da, platzhalter } = await dateiAblegen(
          vorgang.id,
          gewaehlteAkte.id,
          nz(fach),
          p.datei,
          erste ? 'dokument' : 'anlage',
          setzen,
        )

        erste = false
        gelungen++
        setzen(war_da ? 'vorhanden' : 'fertig', platzhalter ? 'Platzhalter ersetzt' : undefined)
      } catch (e) {
        setzen('fehler', e instanceof Error ? e.message : String(e))
      }
    }

    setLaeuft(false)
    if (!gelungen) {
      return setFehler('Keine Datei konnte abgelegt werden; der Vorgang steht leer.')
    }
    fertig()
  }

  const fertigeZahl = posten.filter((p) =>
    ['fertig', 'vorhanden'].includes(p.stand),
  ).length

  return (
    <Dialog
      titel="Dokument hinzufügen"
      unterzeile={
        akte
          ? `${akte.aktenzeichen} · ${akte.rubrum ?? ''}`
          : 'Datei wählen oder in das Feld ziehen'
      }
      breite="breit"
      schliessen={schliessen}
      fuss={
        <>
          {laeuft && (
            <span className="links" style={{ fontSize: '0.84rem', color: 'var(--tinte-leise)' }}>
              {fertigeZahl} von {posten.length} abgelegt
            </span>
          )}
          <button type="button" className="knopf" onClick={schliessen} disabled={laeuft}>
            Abbrechen
          </button>
          <button type="submit" form="dokform" className="knopf haupt" disabled={laeuft}>
            {laeuft ? 'Lädt hoch …' : 'Hinzufügen'}
          </button>
        </>
      }
    >
      <form id="dokform" className="dialog-koerper" onSubmit={hochladen}>
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 14 }}>
            {fehler}
          </p>
        )}

        <div
          className={ueber ? 'ablegeflaeche ueber' : 'ablegeflaeche'}
          onDragOver={(e) => {
            e.preventDefault()
            setUeber(true)
          }}
          onDragLeave={() => setUeber(false)}
          onDrop={fallenlassen}
          onClick={() => feld.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') feld.current?.click()
          }}
        >
          <strong>Dateien hierher ziehen</strong>
          <span>oder klicken, um sie auszuwählen – mehrere auf einmal sind möglich</span>
          <input
            ref={feld}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              dateienNehmen(e.target.files)
              e.target.value = ''
            }}
          />
        </div>

        {posten.length > 0 && (
          <ul className="dateiliste">
            {posten.map((p, i) => (
              <li key={i} className={p.stand === 'fehler' ? 'fehler' : undefined}>
                <span className="name">{p.datei.name}</span>
                <span className="groesse">{groesse(p.datei.size)}</span>
                <span className="stand">
                  {p.stand === 'offen' && (i === 0 ? 'Dokument' : 'Anlage')}
                  {p.stand === 'rechnet' && 'Prüfsumme …'}
                  {p.stand === 'laedt' && 'lädt …'}
                  {p.stand === 'fertig' && 'abgelegt'}
                  {p.stand === 'vorhanden' && (p.meldung ?? 'war schon da')}
                  {p.stand === 'fehler' && (p.meldung ?? 'Fehler')}
                </span>
                {!laeuft && (
                  <button
                    type="button"
                    className="knopf schlicht"
                    aria-label="Entfernen"
                    onClick={() => setPosten((alt) => alt.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {posten.length > 1 && (
          <p className="hinweis" style={{ fontSize: '0.78rem', marginTop: 6 }}>
            Die erste Datei wird das Dokument des Vorgangs, die übrigen seine Anlagen.
          </p>
        )}
        {!istSchnell() && posten.length > 0 && (
          <p className="hinweis" style={{ fontSize: '0.78rem', marginTop: 6 }}>
            Ohne HTTPS rechnet der Browser die Prüfsumme selbst – bei großen Dateien
            dauert das einen Moment.
          </p>
        )}

        <Abschnitt titel="Wohin">
          <Gruppe>
            <div className="feld">
              <span>
                Akte<span className="pflicht"> *</span>
              </span>
              <AktenWahl id="dokakte" gewaehlt={gewaehlteAkte} waehlen={setGewaehlteAkte} />
            </div>
            <Auswahl
              id="dokfach"
              titel="Fach"
              wert={fach}
              setzen={setFach}
              leerText="— ohne Fach —"
              werte={faecher.map((f) => ({ wert: f.id, text: f.name }))}
            />
          </Gruppe>
        </Abschnitt>

        <Abschnitt titel="Vorgang">
          <Gruppe>
            <Auswahl
              id="dokart"
              titel="Art"
              wert={art}
              setzen={setArt}
              leerText={null}
              werte={[
                { wert: 'Dokument', text: 'Dokument' },
                { wert: 'Eingangspost', text: 'Eingangspost' },
                { wert: 'Ausgangspost', text: 'Ausgangspost' },
                { wert: 'Schriftsatz', text: 'Schriftsatz' },
                { wert: 'Gerichtliches Schreiben', text: 'Gerichtliches Schreiben' },
                { wert: 'Rechnung', text: 'Rechnung' },
                { wert: 'Vollmacht', text: 'Vollmacht' },
              ]}
            />
            <Auswahl
              id="dokricht"
              titel="Richtung"
              wert={richtung}
              setzen={setRichtung}
              leerText={null}
              werte={[
                { wert: 'eingang', text: 'Eingang' },
                { wert: 'ausgang', text: 'Ausgang' },
                { wert: 'intern', text: 'intern' },
              ]}
            />
          </Gruppe>
          <div style={{ marginTop: 12 }}>
            <Gruppe eins>
              <Text id="dokbetreff" titel="Betreff" wert={betreff} setzen={setBetreff} />
            </Gruppe>
          </div>
        </Abschnitt>
      </form>
    </Dialog>
  )
}
