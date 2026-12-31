import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { useSitzung } from '../anmeldung/Sitzung'
import { FehlerMeldung, Lade, Suchfeld, Tafel } from '../bausteine/Bausteine'
import {
  Tabelle,
  sortierungLesen,
  sortierungSchreiben,
  umschalten,
  type Sortierung,
} from '../bausteine/Tabelle'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { datum, relativ, zahl } from '../lib/format'

type Zeile = {
  id: string
  aktenzeichen: string
  rubrum: string | null
  abgelegt_am: string | null
  ablagenummer: number | null
  ablagegrund: string | null
  archivbox: string | null
  standort: string | null
  aufbewahrung_bis: string | null
  referat: string | null
  letzte_bewegung: string | null
}

const VORGABE: Sortierung = { felder: ['abgelegt_am'], auf: false }

/**
 * Abgelegte Akten stehen nur hier – in der Aktenliste tauchen sie nicht
 * mehr auf. Und nur von hier aus lassen sie sich endgültig entfernen,
 * über kanzlei.akte_entfernen(); die Datenbank weist den Versuch sonst ab.
 */
export function Archiv() {
  const { mitarbeiter: ich } = useSitzung()
  const [params, setParams] = useSearchParams()
  const [suche, setSuche] = useState(params.get('q') ?? '')
  const spaet = useVerzoegert(suche)
  const sortierung = sortierungLesen(params.get('s'), VORGABE)
  const sortSchluessel = params.get('s') ?? ''
  const [weg, setWeg] = useState<Zeile | null>(null)
  const [umfang, setUmfang] = useState<string[] | null>(null)

  const akten = useAbfrage<Zeile[]>(
    () => {
      let q = supabase
        .from('akte_arbeitsstand')
        .select(
          'id, aktenzeichen, rubrum, abgelegt_am, ablagenummer, ablagegrund,' +
            ' archivbox, standort, aufbewahrung_bis, referat, letzte_bewegung',
        )
        .eq('status', 'abgelegt')
      const t = spaet.trim()
      if (t) {
        q = q.or(enthaelt(['aktenzeichen', 'altzeichen', 'rubrum'], t))
      }
      for (const feld of sortierung.felder) {
        q = q.order(feld, { ascending: sortierung.auf, nullsFirst: false })
      }
      return q.limit(200) as never
    },
    [spaet, sortSchluessel],
  )

  async function loeschenVorbereiten(z: Zeile) {
    setWeg(z)
    setUmfang(null)
    const { data } = await supabase.rpc('akte_umfang', { p_akte: z.id })
    if (Array.isArray(data)) {
      setUmfang(
        data
          .filter((r: { anzahl: number }) => Number(r.anzahl) > 0)
          .map((r: { was: string; anzahl: number }) => `${zahl(Number(r.anzahl))} ${r.was}`),
      )
    }
  }

  return (
    <>
      <div className="kopf">
        <div>
          <h1>Archiv</h1>
          <p className="unterzeile">
            Abgelegte Akten. Sie erscheinen in den Arbeitslisten nicht mehr, bleiben
            aber über Suche und Verweis erreichbar.
          </p>
        </div>
        <Suchfeld
          id="archivsuche"
          wert={suche}
          setzen={(s) => {
            setSuche(s)
            const neu = new URLSearchParams(params)
            if (s) neu.set('q', s)
            else neu.delete('q')
            setParams(neu, { replace: true })
          }}
          platzhalter="Aktenzeichen, altes Zeichen oder Rubrum …"
        />
      </div>

      <Tafel
        titel="Abgelegt"
        werkzeug={
          akten.daten && (
            <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
              {zahl(akten.daten.length)} Akten
            </span>
          )
        }
      >
        {akten.laedt ? (
          <Lade was="Archiv" />
        ) : akten.fehler ? (
          <FehlerMeldung text={akten.fehler} erneut={akten.neuLaden} />
        ) : (
          <Tabelle
            zeilen={akten.daten ?? []}
            schluessel={(a) => a.id}
            leerTitel="Keine abgelegte Akte"
            leerText="Akten landen hier, sobald Sie sie auf „abgelegt“ setzen."
            sortierung={sortierung}
            sortieren={(felder) => {
              const neu = new URLSearchParams(params)
              neu.set('s', sortierungSchreiben(umschalten(sortierung, felder)))
              setParams(neu, { replace: true })
            }}
            spalten={[
              {
                kopf: 'Aktenzeichen',
                art: 'fest',
                breite: '130px',
                sortier: ['jahr', 'nummer'],
                zelle: (a) => <Link to={`/akten/${a.id}`}>{a.aktenzeichen}</Link>,
              },
              {
                kopf: 'Rubrum',
                sortier: ['rubrum'],
                zelle: (a) => a.rubrum ?? <i>ohne Rubrum</i>,
              },
              {
                kopf: 'Referat',
                breite: '130px',
                sortier: ['referat'],
                zelle: (a) => a.referat ?? '—',
              },
              {
                kopf: 'Nr.',
                art: 'zahl',
                breite: '60px',
                sortier: ['ablagenummer'],
                zelle: (a) => a.ablagenummer ?? '—',
              },
              {
                kopf: 'Abgelegt',
                art: 'zahl',
                breite: '115px',
                sortier: ['abgelegt_am'],
                zelle: (a) => (
                  <>
                    {datum(a.abgelegt_am)}
                    {a.ablagegrund && (
                      <div style={{ color: 'var(--tinte-schwach)', fontSize: '0.74rem' }}>
                        {a.ablagegrund}
                      </div>
                    )}
                  </>
                ),
              },
              {
                kopf: 'Papierakte',
                breite: '140px',
                sortier: ['archivbox'],
                zelle: (a) =>
                  [a.archivbox, a.standort].filter(Boolean).join(' · ') || '—',
              },
              {
                kopf: 'Aufbewahrung',
                art: 'zahl',
                breite: '130px',
                sortier: ['aufbewahrung_bis'],
                zelle: (a) =>
                  a.aufbewahrung_bis ? (
                    <span title={datum(a.aufbewahrung_bis)}>
                      bis {datum(a.aufbewahrung_bis)}
                    </span>
                  ) : (
                    '—'
                  ),
              },
              {
                kopf: '',
                breite: '110px',
                zelle: (a) =>
                  ich?.rolle === 'admin' ? (
                    <button
                      type="button"
                      className="knopf schlicht"
                      style={{ color: 'var(--gefahr)' }}
                      onClick={() => void loeschenVorbereiten(a)}
                    >
                      Löschen
                    </button>
                  ) : null,
              },
            ]}
          />
        )}
      </Tafel>

      {weg && (
        <LoeschDialog
          titel="Akte endgültig löschen"
          was={
            <>
              Die Akte <strong>{weg.aktenzeichen}</strong>
              {weg.rubrum ? ` – ${weg.rubrum}` : ''} wird vollständig entfernt.
              {weg.abgelegt_am && (
                <>
                  {' '}
                  Abgelegt {relativ(weg.abgelegt_am)}.
                </>
              )}
            </>
          }
          abhaengig={umfang ?? ['Umfang wird ermittelt …']}
          ausfuehren={async () => {
            const { error } = await supabase.rpc('akte_entfernen', { p_akte: weg.id })
            if (!error) {
              setWeg(null)
              akten.neuLaden()
            }
            return { error: error ? { message: error.message } : null }
          }}
          schliessen={() => setWeg(null)}
        />
      )}
    </>
  )
}
