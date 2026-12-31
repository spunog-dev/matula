import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { FehlerMeldung, Lade, Marke, Suchfeld, Tafel } from '../bausteine/Bausteine'
import { Aktionsleiste } from '../bausteine/Aktionsleiste'
import {
  Tabelle,
  sortierungLesen,
  sortierungSchreiben,
  umschalten,
  type Sortierung,
} from '../bausteine/Tabelle'
import { kontaktname, zahl } from '../lib/format'

type Zeile = {
  id: string
  typ: 'natuerliche_person' | 'organisation'
  titel: string | null
  vorname: string | null
  nachname: string | null
  firmenname: string | null
  rechtsform: string | null
  suchname: string | null
  anschrift: { plz: string | null; ort: string | null; strasse: string | null; ist_standard: boolean }[]
  kontaktweg: { typ: string; wert: string; ist_standard: boolean }[]
}

const VORGABE: Sortierung = { felder: ['nachname', 'firmenname'], auf: true }

const FILTER = [
  { schluessel: 'alle', titel: 'Alle' },
  { schluessel: 'natuerliche_person', titel: 'Personen' },
  { schluessel: 'organisation', titel: 'Organisationen' },
] as const

export function Kontakte() {
  const [params, setParams] = useSearchParams()
  const [suche, setSuche] = useState(params.get('q') ?? '')
  const spaet = useVerzoegert(suche)
  const [typ, setTyp] = useState<string>('alle')
  const sortierung = sortierungLesen(params.get('s'), VORGABE)
  const sortSchluessel = params.get('s') ?? ''

  const kontakte = useAbfrage<Zeile[]>(
    () => {
      let q = supabase
        .from('kontakt')
        .select(
          'id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname,' +
            ' anschrift(plz, ort, strasse, ist_standard),' +
            ' kontaktweg(typ, wert, ist_standard)',
        )
        .is('geloescht_am', null)
      if (typ !== 'alle') q = q.eq('typ', typ)
      const t = spaet.trim()
      if (t) {
        q = q.or(enthaelt(['nachname', 'vorname', 'firmenname', 'suchname'], t))
      }
      for (const feld of sortierung.felder) {
        q = q.order(feld, { ascending: sortierung.auf, nullsFirst: false })
      }
      return q.limit(200) as never
    },
    [spaet, typ, sortSchluessel],
  )

  function sucheSetzen(s: string) {
    setSuche(s)
    const neu = new URLSearchParams(params)
    if (s) neu.set('q', s)
    else neu.delete('q')
    setParams(neu, { replace: true })
  }

  return (
    <>
      <div className="kopf">
        <div>
          <h1>Kontakte</h1>
          <p className="unterzeile">
            Mandanten, Gegner, Gerichte, Versicherungen – alle Beteiligten an einer Stelle.
          </p>
        </div>
        <Suchfeld
          id="kontaktsuche"
          wert={suche}
          setzen={sucheSetzen}
          platzhalter="Name, Firma …"
        />
      </div>

      <Aktionsleiste
        nachAenderung={kontakte.neuLaden}
        ohne={['akte', 'notiz', 'frist', 'aufgabe', 'wiedervorlage', 'termin']}
      />

      <Tafel
        titel={
          <div className="knopfgruppe">
            {FILTER.map((f) => (
              <button
                key={f.schluessel}
                type="button"
                aria-pressed={typ === f.schluessel}
                onClick={() => setTyp(f.schluessel)}
              >
                {f.titel}
              </button>
            ))}
          </div>
        }
        werkzeug={
          kontakte.daten && (
            <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
              {zahl(kontakte.daten.length)} angezeigt
              {kontakte.daten.length === 200 && ' (Grenze erreicht – bitte suchen)'}
            </span>
          )
        }
      >
        {kontakte.laedt ? (
          <Lade was="Kontakte" />
        ) : kontakte.fehler ? (
          <FehlerMeldung text={kontakte.fehler} erneut={kontakte.neuLaden} />
        ) : (
          <Tabelle
            zeilen={kontakte.daten ?? []}
            schluessel={(k) => k.id}
            leerTitel="Kein Kontakt gefunden"
            sortierung={sortierung}
            sortieren={(felder) => {
              const neu = new URLSearchParams(params)
              neu.set('s', sortierungSchreiben(umschalten(sortierung, felder)))
              setParams(neu, { replace: true })
            }}
            spalten={[
              {
                kopf: 'Name',
                sortier: ['nachname', 'firmenname'],
                zelle: (k) => <Link to={`/kontakte/${k.id}`}>{kontaktname(k)}</Link>,
              },
              {
                kopf: 'Art',
                breite: '130px',
                sortier: ['typ'],
                zelle: (k) =>
                  k.typ === 'organisation' ? (
                    <Marke ton="akzent">Organisation</Marke>
                  ) : (
                    <Marke>Person</Marke>
                  ),
              },
              {
                kopf: 'Ort',
                breite: '200px',
                zelle: (k) => {
                  const a = k.anschrift?.find((x) => x.ist_standard) ?? k.anschrift?.[0]
                  return a ? [a.plz, a.ort].filter(Boolean).join(' ') || '—' : '—'
                },
              },
              {
                kopf: 'Erreichbar',
                breite: '240px',
                zelle: (k) => {
                  const mail = k.kontaktweg?.find((w) => w.typ === 'email')
                  const tel = k.kontaktweg?.find((w) => w.typ === 'telefon' || w.typ === 'mobil')
                  if (!mail && !tel) return '—'
                  return (
                    <span style={{ fontSize: '0.82rem' }}>
                      {mail?.wert}
                      {mail && tel && <br />}
                      {tel?.wert}
                    </span>
                  )
                },
              },
            ]}
          />
        )}
      </Tafel>
    </>
  )
}
