import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { FehlerMeldung, Kachel, Lade, Suchfeld, Tafel } from '../bausteine/Bausteine'
import {
  Tabelle,
  sortierungLesen,
  sortierungSchreiben,
  umschalten,
  type Sortierung,
} from '../bausteine/Tabelle'
import {
  ART_TEXT,
  Betrag,
  FremdgeldTafel,
  LAGE_TEXT,
  LageMarke,
  StandMarke,
} from '../bausteine/Konto'
import { StatusMarke } from './Uebersicht'
import { datum, geld, zahl } from '../lib/format'

/**
 * Welche Akten sind bezahlt und welche nicht - und zwar so, dass sich die
 * Antwort pruefen laesst: nicht eine Marke, sondern berechnet, gezahlt,
 * offen und was davon faellig ist.
 *
 * Die Zahlen kommen aus der Sicht akte_konto, die ihrerseits auf
 * rechnung_stand aufsetzt: offen = Rechnungsbetrag minus zugeordnete
 * Zahlungen. Die Zuordnung Zahlung->Rechnung steht in rechnungszahlung
 * (Altsystem OPOS).
 */

/**
 * Die Filter, die es um offenes Geld geht, blenden abgelegte Akten NICHT
 * aus: eine Forderung verschwindet nicht, weil die Akte geschlossen wurde -
 * und im Archiv sucht niemand nach Geld. Die uebrigen Filter lassen das
 * Archiv weg, sonst stehen dort lauter erledigte Akten.
 */
const FILTER = [
  { schluessel: 'faellig', titel: 'Fällig', lagen: ['faellig'], archiv: true },
  { schluessel: 'offen', titel: 'Offen', lagen: ['faellig', 'offen'], archiv: true },
  {
    schluessel: 'fremdgeld',
    titel: 'Fremdgeld',
    lagen: ['fremdgeld_offen'],
    archiv: true,
  },
  {
    schluessel: 'erstattung',
    titel: 'Erstattung läuft',
    lagen: ['erstattung_laeuft'],
    archiv: true,
  },
  { schluessel: 'guthaben', titel: 'Guthaben', lagen: ['guthaben'], archiv: true },
  { schluessel: 'bezahlt', titel: 'Bezahlt', lagen: ['bezahlt'], archiv: false },
  {
    schluessel: 'nicht_berechnet',
    titel: 'Nicht berechnet',
    lagen: ['nicht_berechnet'],
    archiv: false,
  },
  { schluessel: 'alle', titel: 'Alle offenen', lagen: [], archiv: false },
] as const

const VORGABE: Sortierung = { felder: ['faellig'], auf: false }

export function Forderungen() {
  const [params, setParams] = useSearchParams()
  const [suche, setSuche] = useState(params.get('q') ?? '')
  const spaet = useVerzoegert(suche)
  const [filter, setFilter] = useState<string>(params.get('f') ?? 'offen')
  const [blatt, setBlatt] = useState<'akten' | 'fremdgeld' | 'klaeren'>('akten')
  const sortierung = sortierungLesen(params.get('s'), VORGABE)
  const sortSchluessel = params.get('s') ?? ''

  const gewaehlt = FILTER.find((f) => f.schluessel === filter) ?? FILTER[1]

  // Die Summen ueber den gesamten Bestand, unabhaengig von Filter und Suche.
  const summe = useAbfrage<{
    offen: number
    faellig: number
    akten: number
    faellige_akten: number
    nicht_berechnet: number
    archiv_akten: number
    archiv_offen: number
  }>(
    async () => {
      // Hier bewusst ohne Filter auf den Status: Forderungen aus abgelegten
      // Akten gehoeren in die Summe, sonst fehlt Geld in der Uebersicht.
      const { data, error } = await supabase
        .from('akte_konto')
        .select('offen, faellig, zahlungslage, status')
        .gt('offen', 0.005)
      if (error) return { data: null, error }
      const zeilen = (data ?? []) as any[]
      const archiv = zeilen.filter((z) => z.status === 'abgelegt')
      const { count: ohne } = await supabase
        .from('akte_konto')
        .select('*', { count: 'exact', head: true })
        .neq('status', 'abgelegt')
        .eq('zahlungslage', 'nicht_berechnet')
      return {
        data: {
          offen: zeilen.reduce((s, z) => s + Number(z.offen), 0),
          faellig: zeilen.reduce((s, z) => s + Number(z.faellig ?? 0), 0),
          akten: zeilen.length,
          faellige_akten: zeilen.filter((z) => Number(z.faellig) > 0.005).length,
          nicht_berechnet: ohne ?? 0,
          archiv_akten: archiv.length,
          archiv_offen: archiv.reduce((s, z) => s + Number(z.offen), 0),
        },
        error: null,
      } as never
    },
    [],
  )

  const akten = useAbfrage<any[]>(
    () => {
      let q = supabase.from('akte_konto').select('*')
      if (!gewaehlt.archiv) q = q.neq('status', 'abgelegt')
      if (gewaehlt.lagen.length) q = q.in('zahlungslage', gewaehlt.lagen)
      const t = spaet.trim()
      if (t) q = q.or(enthaelt(['aktenzeichen', 'rubrum'], t))
      for (const feld of sortierung.felder) {
        q = q.order(feld, { ascending: sortierung.auf, nullsFirst: false })
      }
      return q.limit(200) as never
    },
    [spaet, filter, sortSchluessel],
  )

  // Die Rechnungen, bei denen gebuchter Stand und zugeordnete Zahlungen
  // nicht zusammenpassen - uebernommene Widersprueche aus dem Altsystem.
  const klaeren = useAbfrage<any[]>(
    () =>
      supabase
        .from('rechnung_stand')
        .select('*')
        .not('zu_klaeren', 'is', null)
        .order('bruttobetrag', { ascending: false })
        .limit(200) as never,
    [],
  )

  function paramSetzen(name: string, wert: string | null) {
    const neu = new URLSearchParams(params)
    if (wert) neu.set(name, wert)
    else neu.delete(name)
    setParams(neu, { replace: true })
  }

  const s = summe.daten
  const angezeigt = akten.daten ?? []
  const summeAngezeigt = angezeigt.reduce((x, a) => x + Number(a.offen ?? 0), 0)

  return (
    <>
      <div className="kopf">
        <div>
          <h1>Forderungen</h1>
          <p className="unterzeile">
            Offen heißt: Rechnungsbetrag minus die Zahlungen, die ihr zugeordnet
            sind. Fällig heißt: das Zahlungsziel ist überschritten.
            Kostenfestsetzungsanträge zählen nicht als Forderung – sie sind der
            Weg, eine bereits gestellte Rechnung von der Gegenseite
            einzutreiben, und stehen unter „Erstattung läuft".
          </p>
        </div>
        <Suchfeld
          id="forderungssuche"
          wert={suche}
          setzen={(x) => {
            setSuche(x)
            paramSetzen('q', x)
          }}
          platzhalter="Aktenzeichen oder Rubrum …"
        />
      </div>

      <div className="kacheln">
        <Kachel
          titel="Offen"
          wert={s ? geld(s.offen) : '…'}
          fuss={s ? `auf ${zahl(s.akten)} Akten` : 'wird gerechnet'}
          ton={s && s.offen > 0 ? 'warn' : undefined}
        />
        <Kachel
          titel="Davon fällig"
          wert={s ? geld(s.faellig) : '…'}
          fuss={s ? `auf ${zahl(s.faellige_akten)} Akten` : ''}
          ton={s && s.faellig > 0 ? 'gefahr' : undefined}
        />
        <Kachel
          titel="Nicht berechnet"
          wert={s ? zahl(s.nicht_berechnet) : '…'}
          fuss="Akten ohne Abrechnung"
        />
        <Kachel
          titel="Zu klären"
          wert={klaeren.daten ? zahl(klaeren.daten.length) : '…'}
          fuss="Widersprüche aus dem Altsystem"
          ton={klaeren.daten && klaeren.daten.length > 0 ? 'warn' : undefined}
        />
      </div>

      {s && s.archiv_akten > 0 && (
        <Tafel>
          <p style={{ margin: 0, padding: '10px 15px', fontSize: '0.86rem' }}>
            <strong>
              {zahl(s.archiv_akten)} abgelegte Akten tragen noch {geld(s.archiv_offen)}{' '}
              offene Forderung.
            </strong>{' '}
            Sie stehen in den Filtern „Fällig" und „Offen" mit – im Archiv würde
            niemand nach Geld suchen. Prüfen Sie dort die Verjährung: die
            Regelfrist beträgt drei Jahre zum Jahresende (§§ 195, 199 BGB).
          </p>
        </Tafel>
      )}

      <div className="knopfgruppe" style={{ margin: '14px 0' }}>
        {(
          [
            ['akten', 'Akten'],
            ['fremdgeld', 'Fremdgeld'],
            ['klaeren', 'Zu klären'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" aria-pressed={blatt === k} onClick={() => setBlatt(k)}>
            {t}
          </button>
        ))}
      </div>

      {blatt === 'fremdgeld' && <FremdgeldTafel />}

      {blatt === 'klaeren' && (
        <Tafel
          titel="Zu klären"
          werkzeug={
            <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
              {zahl(klaeren.daten?.length ?? 0)} Abrechnungen
            </span>
          }
        >
          <p
            style={{
              margin: 0,
              padding: '8px 15px',
              fontSize: '0.82rem',
              color: 'var(--tinte-leise)',
              borderBottom: '1px solid var(--linie)',
            }}
          >
            Hier passt der im Altsystem gebuchte Zahlungsstand nicht zu den
            Zahlungen, die der Rechnung zugeordnet sind. Meist steht eine Zahlung
            doppelt oder gar nicht in der Zuordnung. Nichts davon wurde
            stillschweigend entschieden – es steht hier, damit Sie es entscheiden.
          </p>
          {klaeren.laedt ? (
            <Lade was="Abrechnungen" />
          ) : (
            <Tabelle
              zeilen={klaeren.daten ?? []}
              schluessel={(r) => r.id}
              leerTitel="Nichts zu klären"
              leerText="Gebuchter Stand und zugeordnete Zahlungen passen überall zusammen."
              spalten={[
                {
                  kopf: 'Nummer',
                  art: 'fest',
                  breite: '110px',
                  zelle: (r) =>
                    r.akte_id ? (
                      <Link to={`/akten/${r.akte_id}`}>{r.rechnungsnummer}</Link>
                    ) : (
                      r.rechnungsnummer
                    ),
                },
                { kopf: 'Datum', breite: '96px', zelle: (r) => datum(r.datum) },
                {
                  kopf: 'Empfänger',
                  zelle: (r) => r.empfaenger_text ?? <i>ohne Empfänger</i>,
                },
                {
                  kopf: 'Betrag',
                  art: 'zahl',
                  breite: '110px',
                  zelle: (r) => <Betrag wert={r.bruttobetrag} />,
                },
                {
                  kopf: 'Zugeordnet',
                  art: 'zahl',
                  breite: '110px',
                  zelle: (r) => <Betrag wert={r.gezahlt} />,
                },
                {
                  kopf: 'Gebuchter Stand',
                  breite: '140px',
                  zelle: (r) => <StandMarke stand={r.zahlungsstand} />,
                },
                {
                  kopf: 'Woran es liegt',
                  zelle: (r) => (
                    <span style={{ fontSize: '0.82rem' }}>{r.zu_klaeren}</span>
                  ),
                },
              ]}
            />
          )}
        </Tafel>
      )}

      {blatt === 'akten' && (
        <Tafel
          titel={
            <div className="knopfgruppe">
              {FILTER.map((f) => (
                <button
                  key={f.schluessel}
                  type="button"
                  aria-pressed={filter === f.schluessel}
                  onClick={() => {
                    setFilter(f.schluessel)
                    paramSetzen('f', f.schluessel)
                  }}
                >
                  {f.titel}
                </button>
              ))}
            </div>
          }
          werkzeug={
            akten.daten && (
              <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
                {zahl(angezeigt.length)} Akten
                {summeAngezeigt > 0.005 && ` · ${geld(summeAngezeigt)} offen`}
                {angezeigt.length === 200 && ' (Grenze erreicht – bitte suchen)'}
              </span>
            )
          }
        >
          {akten.laedt ? (
            <Lade was="Akten" />
          ) : akten.fehler ? (
            <FehlerMeldung text={akten.fehler} erneut={akten.neuLaden} />
          ) : (
            <Tabelle
              zeilen={angezeigt}
              schluessel={(a) => a.akte_id}
              leerTitel="Keine Akte in dieser Lage"
              leerText="Anderen Filter wählen oder Suchbegriff ändern."
              sortierung={sortierung}
              sortieren={(felder) =>
                paramSetzen('s', sortierungSchreiben(umschalten(sortierung, felder)))
              }
              spalten={[
                {
                  kopf: 'Aktenzeichen',
                  art: 'fest',
                  breite: '120px',
                  sortier: ['jahr', 'nummer'],
                  zelle: (a) => <Link to={`/akten/${a.akte_id}`}>{a.aktenzeichen}</Link>,
                },
                {
                  kopf: 'Rubrum',
                  sortier: ['rubrum'],
                  zelle: (a) => a.rubrum ?? <i>ohne Rubrum</i>,
                },
                {
                  kopf: 'Berechnet',
                  art: 'zahl',
                  breite: '112px',
                  sortier: ['berechnet'],
                  zelle: (a) => <Betrag wert={a.berechnet} />,
                },
                {
                  kopf: 'Gezahlt',
                  art: 'zahl',
                  breite: '112px',
                  sortier: ['gezahlt'],
                  zelle: (a) => <Betrag wert={a.gezahlt} />,
                },
                {
                  kopf: 'Offen',
                  art: 'zahl',
                  breite: '112px',
                  sortier: ['offen'],
                  zelle: (a) =>
                    Number(a.offen) > 0.005 ? (
                      <strong
                        style={{
                          color: Number(a.faellig) > 0.005 ? 'var(--gefahr)' : undefined,
                        }}
                      >
                        {geld(a.offen)}
                      </strong>
                    ) : (
                      <span style={{ color: 'var(--tinte-schwach)' }}>—</span>
                    ),
                },
                {
                  kopf: 'Erstattung',
                  art: 'zahl',
                  breite: '110px',
                  sortier: ['erstattung'],
                  zelle: (a) => (
                    <span
                      title={
                        Number(a.erstattung) > 0.005
                          ? 'Kostenfestsetzung gegen die Gegenseite – kein zusätzliches Honorar'
                          : undefined
                      }
                    >
                      <Betrag wert={a.erstattung} />
                    </span>
                  ),
                },
                {
                  kopf: 'Guthaben',
                  art: 'zahl',
                  breite: '104px',
                  sortier: ['guthaben'],
                  zelle: (a) => <Betrag wert={a.guthaben} />,
                },
                {
                  kopf: 'Fremdgeld',
                  art: 'zahl',
                  breite: '110px',
                  sortier: ['fremdgeld_saldo'],
                  zelle: (a) => <Betrag wert={a.fremdgeld_saldo} />,
                },
                {
                  kopf: 'Lage',
                  breite: '150px',
                  sortier: ['zahlungslage'],
                  zelle: (a) => (
                    <>
                      <LageMarke lage={a.zahlungslage} />
                      {a.tage_ueberfaellig != null && a.tage_ueberfaellig > 0 && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--gefahr)' }}>
                          seit {zahl(a.tage_ueberfaellig)} Tagen
                        </div>
                      )}
                      {a.zu_klaeren > 0 && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--tinte-leise)' }}>
                          {zahl(a.zu_klaeren)} zu klären
                        </div>
                      )}
                    </>
                  ),
                },
                {
                  kopf: 'Bearbeitung',
                  breite: '140px',
                  sortier: ['status'],
                  zelle: (a) => <StatusMarke status={a.status} />,
                },
              ]}
            />
          )}
        </Tafel>
      )}
    </>
  )
}

/** Die Arten der Abrechnung – für die Legende unter der Tabelle. */
export const ABRECHNUNGSARTEN = Object.entries(ART_TEXT)
export const ZAHLUNGSLAGEN = Object.entries(LAGE_TEXT)
