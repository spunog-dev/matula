import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAbfrage, useVerzoegert } from '../lib/abfrage'
import { FehlerMeldung, Lade, Marke, Suchfeld, Tafel } from '../bausteine/Bausteine'
import {
  Tabelle,
  sortierungLesen,
  sortierungSchreiben,
  umschalten,
  type Sortierung,
} from '../bausteine/Tabelle'
import { Vorschau, istAnzeigbar } from '../bausteine/Vorschau'
import { datum, groesse, zahl } from '../lib/format'
import type { DokumentMitAkte } from '../lib/typen'

const VORGABE: Sortierung = { felder: ['zuletzt'], auf: false }

export function Dokumente() {
  const [params, setParams] = useSearchParams()
  const [suche, setSuche] = useState(params.get('q') ?? '')
  const spaet = useVerzoegert(suche)
  const sortierung = sortierungLesen(params.get('s'), VORGABE)
  const sortSchluessel = params.get('s') ?? ''

  const dokumente = useAbfrage<DokumentMitAkte[]>(
    () => {
      let q = supabase.from('dokument_akte').select('*')
      const t = spaet.trim()
      if (t) {
        q = q.or(
          `dateiname.ilike.%${t}%,aktenzeichen.ilike.%${t}%,` +
            `altzeichen.ilike.%${t}%,rubrum.ilike.%${t}%`,
        )
      }
      for (const feld of sortierung.felder) {
        q = q.order(feld, { ascending: sortierung.auf, nullsFirst: false })
      }
      return q.limit(200) as never
    },
    [spaet, sortSchluessel],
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
          <h1>Dokumente</h1>
          <p className="unterzeile">
            Jede Datei steht einmal, adressiert über ihre Prüfsumme – dieselbe Datei
            an mehreren Akten erscheint je Akte.
          </p>
        </div>
        <Suchfeld
          id="dokumentsuche"
          wert={suche}
          setzen={sucheSetzen}
          platzhalter="Dateiname, Aktenzeichen, Rubrum …"
        />
      </div>

      <Tafel
        titel="Zuletzt bewegt"
        werkzeug={
          dokumente.daten && (
            <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
              {zahl(dokumente.daten.length)} angezeigt
              {dokumente.daten.length === 200 && ' (Grenze erreicht – bitte suchen)'}
            </span>
          )
        }
      >
        {dokumente.laedt ? (
          <Lade was="Dokumente" />
        ) : dokumente.fehler ? (
          <FehlerMeldung text={dokumente.fehler} erneut={dokumente.neuLaden} />
        ) : (
          <Tabelle
            zeilen={dokumente.daten ?? []}
            schluessel={(d, i) => `${d.dokument_id}-${d.akte_id}-${i}`}
            leerTitel="Keine Dokumente gefunden"
            sortierung={sortierung}
            sortieren={(felder) => {
              const neu = new URLSearchParams(params)
              neu.set('s', sortierungSchreiben(umschalten(sortierung, felder)))
              setParams(neu, { replace: true })
            }}
            spalten={[
              {
                kopf: 'Datei',
                sortier: ['dateiname'],
                zelle: (d) => <DokumentZelle d={d} />,
              },
              {
                kopf: 'Akte',
                breite: '230px',
                sortier: ['aktenzeichen'],
                zelle: (d) => (
                  <>
                    <Link
                      to={`/akten/${d.akte_id}`}
                      style={{ fontFamily: 'var(--schrift-fest)', fontSize: '0.8rem' }}
                    >
                      {d.aktenzeichen}
                    </Link>
                    <div style={{ color: 'var(--tinte-schwach)', fontSize: '0.8rem' }}>
                      {d.rubrum}
                    </div>
                  </>
                ),
              },
              {
                kopf: 'Größe',
                art: 'zahl',
                breite: '90px',
                sortier: ['groesse_bytes'],
                zelle: (d) => groesse(d.groesse_bytes),
              },
              {
                kopf: 'Zuletzt',
                art: 'zahl',
                breite: '110px',
                sortier: ['zuletzt'],
                zelle: (d) => datum(d.zuletzt),
              },
            ]}
          />
        )}
      </Tafel>
    </>
  )
}

/**
 * Dateiname mit Zustand und Abruf.
 *
 * Drei Faelle:
 *   - im Dateispeicher   -> signierte URL, 60 Sekunden gueltig
 *   - nur Platzhalter    -> dasselbe, aber als Platzhalter gekennzeichnet
 *   - nicht hochgeladen  -> Pfad auf der Platte, kein Abruf moeglich
 */
export function DokumentZelle({
  d,
  klein = false,
}: {
  d: {
    dokument_id: string
    dateiname: string
    endung?: string | null
    mime_typ?: string | null
    storage_schluessel?: string | null
    ist_platzhalter?: boolean
    pfad_original?: string | null
    groesse_bytes?: number | null
  }
  klein?: boolean
}) {
  // Die Datei wird im Programm gezeigt, nicht heruntergeladen. Was sich
  // nicht zeigen laesst, etwa Excel, sagt der Dialog und bietet das
  // Herunterladen an.
  const [offen, setOffen] = useState(false)

  return (
    <div style={{ minWidth: 0 }}>
      <span
        style={{
          display: 'flex',
          gap: 6,
          alignItems: 'baseline',
          flexWrap: 'wrap',
          fontSize: klein ? '0.84rem' : undefined,
        }}
      >
        {d.storage_schluessel ? (
          <button
            type="button"
            className="knopf schlicht"
            style={{ padding: 0, color: 'var(--akzent)', fontWeight: 600 }}
            onClick={() => setOffen(true)}
            title={
              istAnzeigbar(d) ? 'Ansehen' : 'Format kann der Browser nicht zeigen'
            }
          >
            {d.dateiname}
          </button>
        ) : (
          <span style={{ fontWeight: klein ? 400 : 600 }}>{d.dateiname}</span>
        )}
        {d.ist_platzhalter && <Marke ton="warn">Platzhalter</Marke>}
        {!d.storage_schluessel && <Marke>nicht im Speicher</Marke>}
      </span>
      {!d.storage_schluessel && d.pfad_original && (
        <div
          style={{
            fontFamily: 'var(--schrift-fest)',
            fontSize: '0.74rem',
            color: 'var(--tinte-schwach)',
            overflowWrap: 'anywhere',
          }}
        >
          {d.pfad_original}
        </div>
      )}
      {offen && (
        <Vorschau datei={d} schliessen={() => setOffen(false)} />
      )}
    </div>
  )
}
