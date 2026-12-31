import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useSitzung } from '../anmeldung/Sitzung'
import { FehlerMeldung, Lade } from '../bausteine/Bausteine'
import { useAbfrage } from '../lib/abfrage'
import { dateiAblegen } from '../lib/dateien'
import { datum, kontaktname } from '../lib/format'
import { supabase } from '../lib/supabase'
import { wordDatei } from './docx'
import { useMelden } from './stand'
import { Kopf, heute } from './teile'

type Empfaenger = {
  eigenes_az: string | null; rolle: { bezeichnung: string } | null
  kontakt: NonNullable<Parameters<typeof kontaktname>[0]> & { id: string; anrede: string | null; briefanrede: string | null; anschrift: { strasse: string | null; plz: string | null; ort: string | null; ist_standard: boolean }[] }
}

const anrede = (k: Empfaenger['kontakt']) =>
  k.briefanrede?.trim().replace(/,$/, '') ||
  (k.anrede === 'Herr' ? `Sehr geehrter Herr ${[k.titel, k.nachname].filter(Boolean).join(' ')}` : k.anrede === 'Frau' ? `Sehr geehrte Frau ${[k.titel, k.nachname].filter(Boolean).join(' ')}` : 'Sehr geehrte Damen und Herren')

export function Brief() {
  const { id = '' } = useParams()
  const gehe = useNavigate()
  const melden = useMelden()
  const { mitarbeiter } = useSitzung()
  // Der Entwurf übersteht das Neuladen, nicht aber das Schließen des Fensters.
  const merker = `brief-${id}`
  const [text, setText] = useState(() => sessionStorage.getItem(merker) ?? '')
  const [betreff, setBetreff] = useState<string | null>(null)
  const [wahl, setWahl] = useState(0)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const lage = useAbfrage<{ akte: { aktenzeichen: string; rubrum: string | null }; empfaenger: Empfaenger[] }>(
    async () => {
      const [a, b] = await Promise.all([
        supabase.from('akte').select('aktenzeichen, rubrum').eq('id', id).single(),
        supabase.from('akte_beteiligung').select('eigenes_az, rolle:rolle_id(bezeichnung), kontakt:kontakt_id(id, typ, anrede, briefanrede, titel, vorname, nachname, firmenname, rechtsform, suchname, anschrift(strasse, plz, ort, ist_standard))').eq('akte_id', id),
      ])
      const empfaenger = ((b.data ?? []) as unknown as Empfaenger[]).filter((x) => x.kontakt).sort((x, y) => +(y.rolle?.bezeichnung === 'Mandant') - +(x.rolle?.bezeichnung === 'Mandant'))
      return { data: a.data && { akte: a.data, empfaenger }, error: a.error ?? b.error }
    },
    [id],
  )
  if (lage.fehler) return <FehlerMeldung text={lage.fehler} erneut={lage.neuLaden} />
  if (!lage.daten) return <Lade was="Akte" />
  const { akte, empfaenger } = lage.daten
  const an = empfaenger[wahl]
  const k = an?.kontakt
  const ort = k && (k.anschrift.find((a) => a.ist_standard) ?? k.anschrift[0])
  const zeile = betreff ?? `${akte.rubrum ?? ''}`
  const gruss = k ? anrede(k) : 'Sehr geehrte Damen und Herren'

  const ablegen = async () => {
    setLaeuft(true)
    setFehler(null)
    const word = wordDatei([
      { text: [kontaktname(k), ort?.strasse, [ort?.plz, ort?.ort].filter(Boolean).join(' ')].filter(Boolean).join('\n') },
      { text: datum(heute()), rechts: true },
      { text: [zeile, `Unser Zeichen: ${akte.aktenzeichen}`, an?.eigenes_az && `Ihr Zeichen: ${an.eigenes_az}`].filter(Boolean).join('\n'), fett: true },
      { text: `${gruss},` },
      ...text.trim().split(/\n\s*\n/).map((t) => ({ text: t })),
      { text: `Mit freundlichen Grüßen\n\n\n${mitarbeiter?.name ?? ''}` },
    ])
    const name = `Brief an ${k ? kontaktname(k) : 'Unbekannt'}, ${datum(heute())}.docx`.replace(/[\\/:*?"<>|]/g, '_')
    const datei = new File([word as BlobPart], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    const { data: fach } = await supabase.from('aktenordner').select('id').eq('akte_id', id).eq('name', 'Dokumente').is('geloescht_am', null).limit(1).maybeSingle()
    const { data: vorgang, error } = await supabase.from('vorgang')
      .insert({ akte_id: id, ordner_id: fach?.id ?? null, kontakt_id: k?.id ?? null, art: 'Ausgangspost', betreff: `Brief: ${zeile}`, zeitpunkt: new Date().toISOString(), bearbeiter_id: mitarbeiter?.id, richtung: 'ausgang' })
      .select('id').single()
    try {
      if (error || !vorgang) throw new Error(error?.message)
      await dateiAblegen(vorgang.id, id, fach?.id ?? null, datei, 'dokument')
    } catch (e) {
      if (vorgang) await supabase.from('vorgang').delete().eq('id', vorgang.id)
      setLaeuft(false)
      return setFehler(`Der Brief wurde nicht abgelegt: ${e instanceof Error ? e.message : e}`)
    }
    sessionStorage.removeItem(merker)
    melden({ text: 'Brief als Word-Datei in der Akte abgelegt' })
    gehe(`/akten/${id}`)
  }

  return (
    <div className="brief">
      <Kopf titel="Brief schreiben"><span className="leise">Akte {akte.aktenzeichen}</span></Kopf>
      {fehler && <p className="fehler" role="alert">{fehler}</p>}
      <section className="karte">
        <div className="felder">
          <label>An<select value={wahl} onChange={(e) => setWahl(+e.target.value)}>{empfaenger.map((x, i) => <option key={i} value={i}>{kontaktname(x.kontakt)}, {x.rolle?.bezeichnung}</option>)}</select></label>
          <label>Betreff<input value={zeile} onChange={(e) => setBetreff(e.target.value)} /></label>
        </div>
        <p>{gruss},</p>
        <textarea aria-label="Text des Briefs" autoFocus value={text} onChange={(e) => { setText(e.target.value); sessionStorage.setItem(merker, e.target.value) }} placeholder="Schreib hier deinen Brief" />
        <p>Mit freundlichen Grüßen<br />{mitarbeiter?.name}</p>
      </section>
      <div className="reihe">
        <button type="button" className="haupt" disabled={!text.trim() || !empfaenger.length || laeuft} onClick={() => void ablegen()}>{laeuft ? 'Wird abgelegt …' : 'Als Word-Datei in die Akte legen'}</button>
      </div>
      <p className="leise">{empfaenger.length ? 'Verschickt wird nichts. In der Akte kannst du die Datei herunterladen, in Word öffnen und auf deinen Briefbogen setzen.' : 'Trag zuerst einen Beteiligten in der Akte ein, dann gibt es einen Empfänger.'}</p>
    </div>
  )
}
