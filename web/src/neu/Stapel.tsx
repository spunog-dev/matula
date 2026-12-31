import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSitzung } from '../anmeldung/Sitzung'
import { FehlerMeldung, Lade } from '../bausteine/Bausteine'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { AktenWahl } from '../bausteine/Suchwahl'
import { Vorschau } from '../bausteine/Vorschau'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { datumZeit } from '../lib/format'
import { supabase } from '../lib/supabase'
import { DokumentPosteingang } from '../seiten/DokumentPosteingang'
import { useMelden } from './stand'
import { Kopf, Wahl, type AkteKurz } from './teile'

type Datei = { dokument_id: string; dateiname: string; mime_typ: string | null; groesse_bytes: number | null; storage_schluessel: string | null; pfad_original: string | null }
type Nachricht = {
  id: string; kanal: string; betreff: string | null; absender: string | null; empfangen_am: string | null; gesendet_am: string | null
  dokument: Datei | null
  vorgang: { akte_id: string | null; akte: AkteKurz | null; vorgang_dokument: { id: string; storage_schluessel: string | null; geloescht_am: string | null; dokument: Datei | null }[] } | null
}
type Vorschlag = AkteKurz & { status: string; grund: string }
type Kanal = 'alle' | 'bea' | 'email' | 'dateien'

const KANAL: Record<string, string> = { bea: 'beA', email: 'E-Mail', egvp: 'EGVP', brief: 'Brief', fax: 'Fax' }
const FELDER = `id, kanal, betreff, absender, empfangen_am, gesendet_am,
  dokument:dokument_id(dokument_id:id, dateiname, mime_typ, groesse_bytes, storage_schluessel, pfad_original),
  vorgang:vorgang_id(akte_id, akte:akte_id(id, aktenzeichen, rubrum), vorgang_dokument(id, storage_schluessel, geloescht_am, dokument:dokument_id(dokument_id:id, dateiname, mime_typ, groesse_bytes, storage_schluessel, pfad_original)))`

const dateien = (n: Nachricht): Datei[] => {
  const amVorgang = (n.vorgang?.vorgang_dokument ?? []).filter((v) => v.dokument && !v.geloescht_am).map((v) => ({ ...v.dokument!, storage_schluessel: v.storage_schluessel ?? v.dokument!.storage_schluessel }))
  return amVorgang.length ? amVorgang : n.dokument ? [n.dokument] : []
}

export function Stapel() {
  const melden = useMelden()
  const { mitarbeiter } = useSitzung()
  const [kanal, setKanal] = useState<Kanal>('alle')
  const [q, setQ] = useState('')
  const [grenze, setGrenze] = useState(40)
  const [runde, setRunde] = useState(0)
  const [gewaehlt, setGewaehlt] = useState('')
  const [alleAbhaken, setAlleAbhaken] = useState(false)
  const spaet = useVerzoegert(q.trim())
  const neu = () => { setRunde((r) => r + 1); window.dispatchEvent(new Event('stapel')) }

  const offen = useAbfrage<{ gesamt: number; abgelegt: number }>(
    async () => {
      const zaehle = () => supabase.from('nachricht').select('id, vorgang!inner(akte_id)', { count: 'exact', head: true }).eq('richtung', 'eingang').is('gesichtet_am', null)
      const [g, a] = await Promise.all([
        supabase.from('nachricht').select('id', { count: 'exact', head: true }).eq('richtung', 'eingang').is('gesichtet_am', null),
        zaehle().not('vorgang.akte_id', 'is', null),
      ])
      return { data: { gesamt: g.count ?? 0, abgelegt: a.count ?? 0 }, error: g.error ?? a.error }
    },
    [runde],
  )
  const liste = useAbfrage<Nachricht[]>(
    () => {
      let n = supabase.from('nachricht').select(FELDER).eq('richtung', 'eingang').is('gesichtet_am', null)
      if (kanal === 'bea' || kanal === 'email') n = n.eq('kanal', kanal)
      if (spaet) n = n.or(enthaelt(['betreff', 'absender'], spaet))
      return n.order('empfangen_am', { ascending: false, nullsFirst: false }).order('id').limit(grenze) as never
    },
    [kanal, spaet, grenze, runde],
  )
  useEffect(() => { if (gewaehlt) document.getElementById('eingang')?.scrollIntoView({ block: 'nearest' }) }, [gewaehlt])

  const nachrichten = liste.daten ?? []
  const an = nachrichten.find((n) => n.id === gewaehlt) ?? nachrichten[0]

  const erledige = async (n: Nachricht, akte: AkteKurz | null) => {
    // Die nächste Nachricht rückt nach.
    const naechste = nachrichten[nachrichten.indexOf(n) + 1]?.id ?? ''
    const { error } = akte
      ? await supabase.rpc('nachricht_zuordnen', { p_nachricht: n.id, p_akte: akte.id })
      : await supabase.from('nachricht').update({ gesichtet_am: new Date().toISOString(), gesichtet_von: mitarbeiter!.id }).eq('id', n.id)
    if (error) return melden({ text: error.message })
    setGewaehlt(naechste)
    neu()
    melden({
      text: akte ? `In Akte ${akte.aktenzeichen} gelegt` : 'Als gelesen abgehakt',
      zurueck: async () => {
        const r = await supabase.rpc('nachricht_zurueck', { p_nachricht: n.id, p_akte_vorher: n.vorgang?.akte_id ?? null })
        if (r.error) melden({ text: r.error.message })
        setGewaehlt(n.id)
        neu()
      },
    })
  }

  return (
    <>
      <Kopf titel={!offen.daten ? 'Stapel' : offen.daten.gesamt === 0 ? 'Alles erledigt' : offen.daten.gesamt === 1 ? 'Ein Eingang zu prüfen' : `${offen.daten.gesamt.toLocaleString('de-DE')} Eingänge zu prüfen`}>
        {kanal !== 'dateien' && <input type="search" className="filter" aria-label="Eingänge durchsuchen" placeholder="Betreff oder Absender" value={q} onChange={(e) => setQ(e.target.value)} />}
      </Kopf>
      <Wahl name="Eingangsart" wert={kanal} setze={(k) => { setKanal(k); setGewaehlt('') }} werte={[['alle', 'Alle'], ['bea', 'beA'], ['email', 'E-Mail'], ['dateien', 'Dateien ohne Akte']]} />
      {!!offen.daten?.abgelegt && kanal !== 'dateien' && (
        <div className="kasten zeile">
          <span>Schon in ihrer Akte, nur noch nicht abgehakt: {offen.daten.abgelegt.toLocaleString('de-DE')}</span>
          <button type="button" className="neben" onClick={() => setAlleAbhaken(true)}>Alle abhaken</button>
        </div>
      )}
      {kanal === 'dateien' ? <DokumentPosteingang /> : liste.fehler ? <FehlerMeldung text={liste.fehler} erneut={liste.neuLaden} /> : !liste.daten ? <Lade was="Eingänge" /> : !an ? <p className="karte leise">Hier liegt nichts.</p> : (
        <div className="stapel">
          <section aria-label="Eingänge">
            {nachrichten.map((n) => (
              <button key={n.id} type="button" aria-pressed={n === an} onClick={() => setGewaehlt(n.id)}>
                <span>{n.betreff || 'Ohne Betreff'}<small>{n.absender}</small><small>{[KANAL[n.kanal] ?? n.kanal, datumZeit(n.empfangen_am ?? n.gesendet_am), n.vorgang?.akte && `Akte ${n.vorgang.akte.aktenzeichen}`].filter(Boolean).join(', ')}</small></span>
              </button>
            ))}
            {nachrichten.length === grenze && <button type="button" onClick={() => setGrenze(grenze + 40)}>Mehr laden</button>}
          </section>
          <Eingang key={an.id} n={an} erledige={(a) => void erledige(an, a)} />
        </div>
      )}
      {alleAbhaken && (
        <LoeschDialog
          titel="Abgelegte Eingänge abhaken"
          was={<>{offen.daten!.abgelegt.toLocaleString('de-DE')} Eingänge gelten dann als gelesen.</>}
          hinweis="An den Akten und Dateien ändert sich nichts. Auf einmal zurücknehmen lässt sich das nicht."
          knopfText="Alle abhaken"
          schliessen={() => setAlleAbhaken(false)}
          ausfuehren={async () => {
            const { data, error } = await supabase.rpc('abgelegte_nachrichten_sichten')
            if (!error) { setAlleAbhaken(false); neu(); melden({ text: `${Number(data).toLocaleString('de-DE')} Eingänge abgehakt` }) }
            return { error }
          }}
        />
      )}
    </>
  )
}

function Eingang({ n, erledige }: { n: Nachricht; erledige: (a: AkteKurz | null) => void }) {
  const [datei, setDatei] = useState(0)
  const vorschlaege = useAbfrage<Vorschlag[]>(() => supabase.rpc('aktenvorschlag', { p_nachricht: n.id }) as never, [n.id])
  const alle = dateien(n)
  return (
    <div id="eingang" className="mitrand">
      <section className="seite">
        <header className="zeile"><h2>{n.betreff || 'Ohne Betreff'}</h2><small>{n.absender}, {datumZeit(n.empfangen_am ?? n.gesendet_am)}</small></header>
        {alle.length > 1 && <Wahl name="Anhänge" wert={String(datei)} setze={(i) => setDatei(+i)} werte={alle.map((d, i) => [String(i), d.dateiname] as const)} />}
        {alle[datei] ? <Vorschau key={datei} datei={alle[datei]} /> : <p className="leise">Zu dieser Nachricht ist keine Datei gespeichert.</p>}
      </section>
      <aside>
        <section className="karte">
          <h2>Wohin damit?</h2>
          {vorschlaege.fehler ? <FehlerMeldung text={vorschlaege.fehler} erneut={vorschlaege.neuLaden} /> : vorschlaege.laedt ? <Lade was="Vorschläge" /> : vorschlaege.daten!.map((v) => (
            <button key={v.id} type="button" className="vorschlag" onClick={() => erledige(v)}><b>{v.aktenzeichen} {v.rubrum}</b><small>{v.grund}{v.status === 'abgelegt' && ', im Archiv'}</small></button>
          ))}
          <div className="feld"><span>Andere Akte</span><AktenWahl id="stapelakte" gewaehlt={null} waehlen={(a) => a && erledige(a)} nurOffene={false} /></div>
          <button type="button" className="neben" onClick={() => erledige(null)}>Gelesen, ohne Akte abhaken</button>
          <Link className="neben" to="/akten/neu">Neue Akte anlegen</Link>
        </section>
      </aside>
    </div>
  )
}
