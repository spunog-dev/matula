import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FehlerMeldung, Lade } from '../bausteine/Bausteine'
import { useEintraege } from '../bausteine/Kalender'
import { Vorschau } from '../bausteine/Vorschau'
import { FristForm } from '../formulare/FristForm'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { datum, kontaktname } from '../lib/format'
import { supabase } from '../lib/supabase'
import { fristEingabe, plusTage, tageBis } from './logik'
import { useMelden } from './stand'
import { ABSENDER, Fundstelle, Kopf, heute, tag, uhrzeit, type Absender, type AkteKurz } from './teile'

type AkteTreffer = AkteKurz & { mandant: string | null; gegenstand: string | null; status: string }
type KontaktTreffer = Parameters<typeof kontaktname>[0] & { id: string }

const AKTE_SUCHE = ['aktenzeichen', 'altzeichen', 'rubrum', 'gegenstand', 'mandant', 'gegner', 'gericht_zeichen']
const suchAkten = (q: string, grenze: number) =>
  supabase.from('akte_uebersicht').select('id, aktenzeichen, rubrum, mandant, gegenstand, status').or(enthaelt(AKTE_SUCHE, q)).order('letzte_bewegung', { ascending: false, nullsFirst: false }).limit(grenze)
const suchKontakte = (q: string, grenze: number) =>
  supabase.from('kontakt').select('id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname').is('geloescht_am', null).or(enthaelt(['nachname', 'vorname', 'firmenname', 'suchname'], q)).limit(grenze)

export function Start() {
  const gehe = useNavigate()
  const melden = useMelden()
  const [q, setQ] = useState('')
  const [frist, setFrist] = useState<{ akte?: AkteKurz; datum: string } | null>(null)
  const [runde, setRunde] = useState(0)
  const spaet = useVerzoegert(q.trim())

  const eingabe = fristEingabe(q, heute())
  const schnell = useAbfrage<{ akten: AkteTreffer[]; kontakte: KontaktTreffer[] }>(
    async () => {
      if (spaet.length < 2 || /^frist\s/i.test(spaet)) return { data: { akten: [], kontakte: [] }, error: null }
      const [a, k] = await Promise.all([suchAkten(spaet, 5), suchKontakte(spaet, 3)])
      return { data: { akten: (a.data ?? []) as AkteTreffer[], kontakte: (k.data ?? []) as KontaktTreffer[] }, error: a.error ?? k.error }
    },
    [spaet],
  )
  const bald = useEintraege({ nurOffene: true, bis: plusTage(heute(), 30), termineAb: heute(), grenze: 40, runde })
  const zuletzt = useAbfrage<(AkteTreffer & { letzte_bewegung: string | null })[]>(
    () => supabase.from('akte_uebersicht').select('id, aktenzeichen, rubrum, mandant, gegenstand, status, letzte_bewegung').neq('status', 'abgelegt').order('letzte_bewegung', { ascending: false, nullsFirst: false }).limit(5) as never,
    [],
  )

  const absenden = async (e: FormEvent) => {
    e.preventDefault()
    if (!q.trim()) return
    if (!eingabe) return gehe(`/suche?q=${encodeURIComponent(q.trim())}`)
    // Nur bei genau einer passenden Akte vorbelegen, sonst wählt man in der Maske.
    const { data } = await suchAkten(eingabe.name, 2)
    setFrist({ akte: data?.length === 1 ? (data[0] as AkteTreffer) : undefined, datum: eingabe.datum })
  }

  return (
    <div className="start">
      <div className="mitte">
        <h1>Was suchst du?</h1>
        <form onSubmit={absenden} role="search">
          <input id="suchfeld" autoFocus autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Aktenzeichen oder ein Wort aus einem Dokument" aria-label="Suchen oder eintragen" />
          {q.trim().length > 1 && (
            <div className="vorschlaege">
              {eingabe ? (
                <button><small>Eintragen</small><span>Frist am {tag(eingabe.datum)} für {eingabe.name}</span><small>Eingabetaste</small></button>
              ) : (
                <>
                  <button><small>Dokumente</small><span>Überall nach „{q.trim()}“ suchen</span><small>Eingabetaste</small></button>
                  {schnell.daten?.akten.map((a) => <Link key={a.id} to={`/akten/${a.id}`}><small>Akte {a.aktenzeichen}</small><span>{a.rubrum}</span><small>{a.status === 'abgelegt' && 'im Archiv'}</small></Link>)}
                  {schnell.daten?.kontakte.map((k) => <Link key={k!.id} to={`/kontakte/${k!.id}`}><small>Kontakt</small><span>{kontaktname(k)}</span><small /></Link>)}
                </>
              )}
            </div>
          )}
        </form>
        <div className="reihe">
          <Link className="haupt" to="/akten/neu">Neue Akte</Link>
          <button type="button" className="neben" onClick={() => setFrist({ datum: '' })}>Frist eintragen</button>
          <span className="leise">Kurz geht auch: „Frist Müller 11.02.“</span>
        </div>

        <div className="zwei">
          <section>
            <h2>Die nächsten 30 Tage</h2>
            {bald.fehler ? <FehlerMeldung text={bald.fehler} erneut={bald.neuLaden} /> : bald.laedt ? <Lade was="Termine" /> : (
              <div className="tage">
                {bald.daten!.filter((e) => !e.gestrichen && e.art !== 'vorfrist').slice(0, 7).map((e) => {
                  const wann = e.mitZeit ? new Date(e.wann!).toLocaleDateString('sv-SE') : e.wann!.slice(0, 10)
                  const tage = tageBis(heute(), wann)
                  return (
                    <Link key={e.schluessel} to={e.akte ? `/akten/${e.akte.id}?blatt=fristen` : '/kalender'}>
                      <b className={tage < 0 ? 'spaet' : ''}>{tage}</b>
                      <span>{e.titel}<small>{tag(wann)}{e.mitZeit && `, ${uhrzeit(e.wann!)}`}{e.akte && `, ${e.akte.aktenzeichen} ${e.akte.rubrum ?? ''}`}</small></span>
                    </Link>
                  )
                })}
                {!bald.daten!.length && <p className="leise">Keine Fristen und Termine eingetragen.</p>}
              </div>
            )}
          </section>
          <section>
            <h2>Zuletzt bearbeitet</h2>
            {zuletzt.fehler ? <FehlerMeldung text={zuletzt.fehler} erneut={zuletzt.neuLaden} /> : (
              <div className="tage">
                {zuletzt.daten?.map((a) => (
                  <Link key={a.id} to={`/akten/${a.id}`}><b className="klein">{a.aktenzeichen}</b><span>{a.rubrum}<small>{[a.gegenstand, a.letzte_bewegung && datum(a.letzte_bewegung)].filter(Boolean).join(', ')}</small></span></Link>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
      {frist && <FristForm akte={frist.akte} faelligAm={frist.datum} schliessen={() => setFrist(null)} fertig={() => { setFrist(null); setQ(''); setRunde((r) => r + 1); melden({ text: 'Frist eingetragen' }) }} />}
    </div>
  )
}

export type Treffer = {
  dokument_id: string; zuordnung_id: string | null; akte_id: string | null; aktenzeichen: string | null; rubrum: string | null
  dateiname: string; mime_typ: string | null; groesse_bytes: number | null; storage_schluessel: string | null
  zeitpunkt: string | null; von: Absender | null; auszug: string | null
}

export function Suche() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const [lose, setLose] = useState<Treffer | null>(null)
  const treffer = useAbfrage<Treffer[]>(() => supabase.rpc('volltextsuche', { p_frage: q }) as never, [q])
  const andere = useAbfrage<{ akten: AkteTreffer[]; kontakte: KontaktTreffer[] }>(
    async () => {
      const [a, k] = await Promise.all([suchAkten(q, 8), suchKontakte(q, 8)])
      return { data: { akten: (a.data ?? []) as AkteTreffer[], kontakte: (k.data ?? []) as KontaktTreffer[] }, error: a.error ?? k.error }
    },
    [q],
  )
  const inhalt = (t: Treffer) => (
    <>
      <p className="zeile"><b>{t.dateiname}</b><small>{[t.von && ABSENDER[t.von], t.zeitpunkt && datum(t.zeitpunkt)].filter(Boolean).join(', ')}</small></p>
      {t.auszug ? <p><Fundstelle text={t.auszug} /></p> : <p className="leise">Der Dateiname passt.</p>}
      <small>{t.akte_id ? `${t.aktenzeichen} ${t.rubrum ?? ''}` : 'Noch in keiner Akte'}</small>
    </>
  )
  return (
    <>
      <form className="suchzeile" role="search" onSubmit={(e) => { e.preventDefault(); const neu = String(new FormData(e.currentTarget).get('q')).trim(); if (neu) setParams({ q: neu }) }}>
        <input key={q} name="q" type="search" defaultValue={q} aria-label="Suchen" />
        <button className="haupt">Suchen</button>
      </form>
      {andere.fehler && <FehlerMeldung text={andere.fehler} erneut={andere.neuLaden} />}
      {!!(andere.daten?.akten.length || andere.daten?.kontakte.length) && (
        <div className="reihe">
          {andere.daten.akten.map((a) => <Link key={a.id} className="chip" to={`/akten/${a.id}`}>{a.aktenzeichen} {a.rubrum}</Link>)}
          {andere.daten.kontakte.map((k) => <Link key={k!.id} className="chip mandant" to={`/kontakte/${k!.id}`}><i />{kontaktname(k)}</Link>)}
        </div>
      )}
      {treffer.fehler ? <FehlerMeldung text={treffer.fehler} erneut={treffer.neuLaden} /> : treffer.laedt ? <Lade was="Fundstellen" /> : (
        <>
          <Kopf titel={treffer.daten!.length === 0 ? `Kein Dokument enthält „${q}“` : treffer.daten!.length === 30 ? 'Die 30 besten Fundstellen' : treffer.daten!.length === 1 ? 'Eine Fundstelle' : `${treffer.daten!.length} Fundstellen`} />
          <div className="treffer">
            {treffer.daten!.map((t) => t.akte_id
              ? <Link key={t.dokument_id} className={`karte heb ${t.von ?? ''}`} to={`/akten/${t.akte_id}?dok=${t.zuordnung_id}&q=${encodeURIComponent(q)}`}>{inhalt(t)}</Link>
              : <button key={t.dokument_id} type="button" className="karte heb" onClick={() => setLose(t)}>{inhalt(t)}</button>)}
          </div>
          {treffer.daten!.length === 0 && <p className="leise">Mehrere Wörter müssen alle vorkommen. „Genau so“ in Anführungszeichen sucht eine feste Folge, ein Minus schließt ein Wort aus.</p>}
        </>
      )}
      {lose && <Vorschau datei={lose} schliessen={() => setLose(null)} />}
    </>
  )
}
