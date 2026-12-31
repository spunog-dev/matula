import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FehlerMeldung } from '../bausteine/Bausteine'
import { KontaktWahl, type KontaktKurz } from '../bausteine/Suchwahl'
import { nz, nzZahl } from '../formulare/Felder'
import { KontaktForm } from '../formulare/KontaktForm'
import { useAbfrage } from '../lib/abfrage'
import { kontaktname } from '../lib/format'
import { useStammdaten } from '../lib/stammdaten'
import { supabase } from '../lib/supabase'
import { ANLAESSE } from './logik'
import { useMelden } from './stand'
import { Kopf, heute, noch, tag } from './teile'

type Rolle = 'Mandant' | 'Gegner' | 'Sonstiger'
type Fund = { name: string; rolle: string; gegenseite: boolean; akte_id: string; aktenzeichen: string; rubrum: string | null; gleich: boolean }

const ROLLEN: [Rolle, string][] = [['Mandant', 'Mandant'], ['Gegner', 'Gegner'], ['Sonstiger', 'Noch jemand beteiligt?']]
/** Auf der anderen Seite: der neue Mandant war Gegner, oder der neue Gegner war Mandant. */
const widerstreit = (rolle: Rolle, f: Fund) => (rolle === 'Mandant' ? f.gegenseite : rolle === 'Gegner' ? f.rolle === 'Mandant' : f.gegenseite || f.rolle === 'Mandant')

export function NeuesMandat() {
  const gehe = useNavigate()
  const melden = useMelden()
  const { referate } = useStammdaten()
  const [wer, setWer] = useState<Record<Rolle, KontaktKurz | null>>({ Mandant: null, Gegner: null, Sonstiger: null })
  const [neuerKontakt, setNeuerKontakt] = useState<Rolle | null>(null)
  const [rubrum, setRubrum] = useState('')
  const [rubrumEigen, setRubrumEigen] = useState(false)
  const [anlass, setAnlass] = useState('')
  const [ab, setAb] = useState('')
  const [geprueft, setGeprueft] = useState(false)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  useEffect(() => {
    if (!rubrumEigen) setRubrum([wer.Mandant, wer.Gegner].filter(Boolean).map((k) => kontaktname(k)).join(' ./. '))
  }, [wer, rubrumEigen])

  const pruefung = useAbfrage<{ rolle: Rolle; name: string; funde: Fund[] }[]>(
    async () => {
      const belegt = ROLLEN.flatMap(([r]) => (wer[r] ? [[r, wer[r]!] as const] : []))
      const antworten = await Promise.all(belegt.map(([, k]) => supabase.rpc('kollision', { p_kontakt: k.id })))
      return { data: belegt.map(([rolle, k], i) => ({ rolle, name: kontaktname(k), funde: (antworten[i].data ?? []) as Fund[] })), error: antworten.find((x) => x.error)?.error ?? null }
    },
    ROLLEN.map(([r]) => wer[r]?.id),
  )
  useEffect(() => setGeprueft(false), [wer])
  const konflikt = !!pruefung.daten?.some((p) => p.funde.some((f) => widerstreit(p.rolle, f)))
  const fristen = anlass && ab ? ANLAESSE.find((x) => x.id === anlass)!.fristen(ab) : []

  const waehle = (rolle: Rolle, k: KontaktKurz | null) => setWer((w) => ({ ...w, [rolle]: k }))
  const anlegen = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!wer.Mandant) return setFehler('Bitte wähl zuerst den Mandanten.')
    const f = new FormData(e.currentTarget)
    setLaeuft(true)
    setFehler(null)
    const { data, error } = await supabase.rpc('mandat_anlegen', {
      p: {
        rubrum, gegenstand: f.get('gegenstand'), notizen: f.get('notizen'), referat_id: f.get('referat'), angelegt_am: heute(),
        streitwert: nzZahl(String(f.get('streitwert'))),
        beteiligte: ROLLEN.flatMap(([rolle]) => (wer[rolle] ? [{ kontakt_id: wer[rolle]!.id, rolle }] : [])),
        fristen,
      },
    })
    setLaeuft(false)
    if (error) return setFehler(error.message)
    melden({ text: 'Akte angelegt' })
    gehe(`/akten/${data}`)
  }

  return (
    <>
      <Kopf titel="Neue Akte" />
      <form className="mitrand" onSubmit={anlegen}>
        <div>
          {fehler && <p className="fehler" role="alert">{fehler}</p>}
          <section className="karte">
            <h2>Wer ist beteiligt?</h2>
            <div className="felder">
              {ROLLEN.map(([rolle, titel]) => (
                <div key={rolle} className="feld"><span>{titel}</span><KontaktWahl id={`wahl-${rolle}`} gewaehlt={wer[rolle]} waehlen={(k) => waehle(rolle, k)} neuAnlegen={() => setNeuerKontakt(rolle)} /></div>
              ))}
            </div>
            <p className="leise">Gericht, Gegenanwalt und Versicherung trägst du danach in der Akte unter „Beteiligte“ ein.</p>
          </section>
          <section className="karte">
            <h2>Worum geht es?</h2>
            <div className="felder">
              <label>Bezeichnung der Akte<input required value={rubrum} onChange={(e) => { setRubrumEigen(!!nz(e.target.value)); setRubrum(e.target.value) }} /></label>
              <label>Sache<input name="gegenstand" placeholder="Zum Beispiel: Kündigung vom 30.12.2026" /></label>
              <label>Referat<select name="referat" defaultValue=""><option value="">Keine Angabe</option>{Object.values(referate).sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, 'de')).map((r) => <option key={r.id} value={r.id}>{r.bezeichnung}</option>)}</select></label>
              <label>Streitwert in Euro<input name="streitwert" type="number" min="0" step="0.01" /></label>
            </div>
            <label>Notiz<textarea name="notizen" rows={2} /></label>
          </section>
          <section className="karte">
            <h2>Läuft schon eine Frist?</h2>
            <div className="felder">
              <label>Was ist gekommen?<select value={anlass} onChange={(e) => setAnlass(e.target.value)}><option value="">Nichts, keine Frist</option>{ANLAESSE.map((a) => <option key={a.id} value={a.id}>{a.titel}</option>)}</select></label>
              {anlass && <label>{ANLAESSE.find((a) => a.id === anlass)!.ab}<input type="date" required max={heute()} value={ab} onChange={(e) => setAb(e.target.value)} /></label>}
            </div>
            {fristen.length > 0 && <dl className="breit">{fristen.map((f) => <div key={f.bezeichnung}><dt>{tag(f.faellig_am)}</dt><dd>{f.bezeichnung}<small>{noch(f.faellig_am)}, Vorfrist am {tag(f.vorfrist_am)}. Bitte prüfen.</small></dd></div>)}</dl>}
          </section>
        </div>
        <aside>
          <section className="karte">
            <h2>Darf ich das übernehmen?</h2>
            <p className="leise">Geprüft gegen alle Beteiligten in allen Akten, auch im Archiv.</p>
            {pruefung.fehler && <FehlerMeldung text={pruefung.fehler} erneut={pruefung.neuLaden} />}
            <div className="pruefung" aria-live="polite">
              {pruefung.daten?.map((p) => {
                const ernst = p.funde.filter((f) => widerstreit(p.rolle, f))
                const zeige = ernst.length ? ernst : p.funde
                return (
                  <div key={p.rolle} className={ernst.length ? 'gegner' : 'mandant'}>
                    <b>{p.name}</b>
                    {ernst.length ? 'Stand schon auf der anderen Seite:' : p.funde.length ? 'Bekannt, aber kein Widerspruch:' : 'Kein Treffer'}
                    {zeige.slice(0, 5).map((f, i) => <Link key={i} to={`/akten/${f.akte_id}`} target="_blank">{f.name}, {f.rolle} in {f.aktenzeichen}{!f.gleich && ' (ähnlicher Name)'}</Link>)}
                    {zeige.length > 5 && <span>und {zeige.length - 5} weitere</span>}
                  </div>
                )
              })}
            </div>
            {konflikt && <label className="haken"><input type="checkbox" checked={geprueft} onChange={(e) => setGeprueft(e.target.checked)} required />Geprüft, ich darf das Mandat annehmen</label>}
            <button className="haupt" disabled={laeuft || pruefung.laedt || !!pruefung.fehler}>{laeuft ? 'Wird angelegt …' : 'Akte anlegen'}</button>
          </section>
        </aside>
      </form>
      {neuerKontakt && (
        <KontaktForm
          schliessen={() => setNeuerKontakt(null)}
          fertig={async (id) => {
            const { data } = await supabase.from('kontakt').select('id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname').eq('id', id).single()
            if (data) waehle(neuerKontakt, data as KontaktKurz)
            setNeuerKontakt(null)
          }}
        />
      )}
    </>
  )
}
