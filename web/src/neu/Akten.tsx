import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FehlerMeldung, Lade } from '../bausteine/Bausteine'
import { sortierungLesen, sortierungSchreiben, umschalten, type Sortierung } from '../bausteine/Tabelle'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { geld } from '../lib/format'
import { supabase } from '../lib/supabase'
import { STATUS_TEXT } from '../seiten/Uebersicht'
import { Kopf, Wahl, noch, tag, uhrzeit } from './teile'

type Zeile = {
  id: string; aktenzeichen: string; altzeichen: string | null; rubrum: string | null; status: string; gegenstand: string | null
  mandant: string | null; gegner: string | null; gericht: string | null; gericht_zeichen: string | null
  naechste_frist: string | null; frist_was: string | null; termin_am: string | null; termin_was: string | null; termin_ganztaegig: boolean | null
  offener_betrag: string | null; ohne_abrechnung: boolean
}

const STAND = { arbeit: ['neu', 'in_bearbeitung', 'entscheidungsreif', 'wartet'], geld: ['abzurechnen', 'zahlung_offen'], ablagereif: ['ablagereif'], alle: [] } as const
type Stand = keyof typeof STAND

// Das Dringendste zuerst: nächste Frist, dann nächster Termin.
const VORGABE: Sortierung = { felder: ['naechste_frist', 'termin_am'], auf: true }
const SPALTEN: [string, string[]][] = [
  ['Zeichen', ['jahr', 'nummer']], ['Mandant', ['mandant']], ['Gegner', ['gegner']], ['Sache', ['gegenstand']],
  ['Gericht, Behörde', ['gericht']], ['Nächste Frist', VORGABE.felder], ['Nächster Termin', ['termin_am']], ['Offen', ['offener_betrag']],
]

export function AktenListe() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const spaet = useVerzoegert(q.trim())
  const stand = (params.get('stand') ?? 'arbeit') as Stand
  const sortierung = sortierungLesen(params.get('s'), VORGABE)
  const setze = (name: string, wert: string) => setParams((p) => { p.set(name, wert); return p }, { replace: true })

  const akten = useAbfrage<Zeile[]>(
    () => {
      let a = supabase.from('akte_uebersicht').select('id, aktenzeichen, altzeichen, rubrum, status, gegenstand, mandant, gegner, gericht, gericht_zeichen, naechste_frist, frist_was, termin_am, termin_was, termin_ganztaegig, offener_betrag, ohne_abrechnung')
      // Wer sucht, meint alle Akten, auch die im Archiv.
      if (spaet) a = a.or(enthaelt(['aktenzeichen', 'altzeichen', 'rubrum', 'gegenstand', 'mandant', 'gegner', 'gericht', 'gericht_zeichen'], spaet))
      else if (STAND[stand]?.length) a = a.in('status', STAND[stand])
      else a = a.neq('status', 'abgelegt')
      for (const f of sortierung.felder) a = a.order(f, { ascending: sortierung.auf, nullsFirst: false })
      return a.order('letzte_bewegung', { ascending: false, nullsFirst: false }).limit(200) as never
    },
    [spaet, stand, params.get('s')],
  )

  return (
    <>
      <Kopf titel="Akten">
        <input type="search" className="filter" aria-label="Akten suchen" placeholder="Alle Akten durchsuchen" value={q} onChange={(e) => { setQ(e.target.value); setze('q', e.target.value) }} />
        <Link className="haupt" to="/akten/neu">Neue Akte</Link>
      </Kopf>
      <div className="zeile">
        <Wahl name="Bearbeitungsstand" wert={spaet ? ('' as Stand) : stand} setze={(w) => { setQ(''); setParams({ stand: w }, { replace: true }) }} werte={[['arbeit', 'In Arbeit'], ['geld', 'Abrechnen'], ['ablagereif', 'Ablagereif'], ['alle', 'Alle offenen']]} />
        <span className="reihe leise"><Link to="/dokumente">Alle Dokumente</Link><Link to="/archiv">Archiv</Link><Link to="/papierkorb">Papierkorb</Link></span>
      </div>
      <div className="karte">
        {akten.fehler ? <FehlerMeldung text={akten.fehler} erneut={akten.neuLaden} /> : !akten.daten ? <Lade was="Akten" /> : (
          <>
            <table className="akten">
              <thead>
                <tr>
                  {SPALTEN.map(([name, felder]) => {
                    const aktiv = sortierung.felder.join() === felder.join()
                    return <th key={name} aria-sort={aktiv ? (sortierung.auf ? 'ascending' : 'descending') : undefined}><button type="button" onClick={() => setze('s', sortierungSchreiben(umschalten(sortierung, felder)))}>{name}{aktiv && (sortierung.auf ? ' ↑' : ' ↓')}</button></th>
                  })}
                </tr>
              </thead>
              <tbody>
                {akten.daten.map((a) => (
                  <tr key={a.id}>
                    <td>{a.aktenzeichen}<small>{a.altzeichen !== a.aktenzeichen && a.altzeichen}</small></td>
                    <th scope="row"><Link to={`/akten/${a.id}`}>{a.mandant ?? a.rubrum ?? 'Ohne Mandant'}</Link></th>
                    <td data-name="Gegner">{a.gegner}</td>
                    <td data-name="Sache">{a.gegenstand}<small>{STATUS_TEXT[a.status] ?? a.status}</small></td>
                    <td data-name="Gericht">{a.gericht}<small>{a.gericht_zeichen}</small></td>
                    <td data-name="Frist">{a.naechste_frist && <><b className={noch(a.naechste_frist) === 'überfällig' ? 'spaet' : ''}>{tag(a.naechste_frist)}, {noch(a.naechste_frist)}</b><small>{a.frist_was}</small></>}</td>
                    <td data-name="Termin">{a.termin_am && <>{tag(a.termin_am)}{!a.termin_ganztaegig && `, ${uhrzeit(a.termin_am)}`}<small>{a.termin_was}</small></>}</td>
                    <td data-name="Offen">{!a.ohne_abrechnung && Number(a.offener_betrag) > 0 && geld(a.offener_betrag)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!akten.daten.length && <p className="leise">Keine Akte passt dazu.</p>}
            {akten.daten.length === 200 && <p className="leise">Die ersten 200. Such nach einem Namen, um weitere zu sehen.</p>}
          </>
        )}
      </div>
    </>
  )
}
