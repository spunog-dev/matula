import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { FehlerMeldung, Lade, Leer, Marke, Tafel } from './Bausteine'
import { Tabelle } from './Tabelle'
import { datum, geld, zahl } from '../lib/format'

/* --- Vokabular ----------------------------------------------------------- */

/**
 * Der gebuchte Zahlungsstand einer Rechnung, wie Altsystem ihn fuehrte.
 * Davon zu unterscheiden ist der aus den zugeordneten Zahlungen GERECHNETE
 * Offenbetrag - wo beides auseinanderfaellt, sagt es die Spalte zu_klaeren.
 */
export const STAND_TEXT: Record<string, string> = {
  offen: 'offen',
  teilzahlung: 'Teilzahlung',
  gemahnt: 'gemahnt',
  bezahlt: 'bezahlt',
  ueberzahlt: 'überzahlt',
  ausgebucht: 'ausgebucht',
  gutgeschrieben: 'gutgeschrieben',
  storniert: 'storniert',
  zurueckgestellt: 'zurückgestellt',
  geloescht: 'gelöscht',
}

const STAND_TON: Record<string, 'neutral' | 'akzent' | 'warn' | 'gefahr' | 'gut'> = {
  offen: 'warn',
  teilzahlung: 'warn',
  gemahnt: 'gefahr',
  bezahlt: 'gut',
  ueberzahlt: 'akzent',
  ausgebucht: 'neutral',
  gutgeschrieben: 'neutral',
  storniert: 'neutral',
  zurueckgestellt: 'neutral',
  geloescht: 'neutral',
}

export function StandMarke({ stand }: { stand: string }) {
  return <Marke ton={STAND_TON[stand] ?? 'neutral'}>{STAND_TEXT[stand] ?? stand}</Marke>
}

/** Die Art der Abrechnung - nicht jede ist eine Rechnung an den Mandanten. */
export const ART_TEXT: Record<string, string> = {
  rechnung: 'Rechnung',
  vorschuss: 'Vorschuss',
  gutschrift: 'Gutschrift',
  berichtigung: 'Berichtigung',
  beratungshilfe: 'Beratungshilfe',
  pkh: 'PKH',
  kostenfestsetzung: 'Kostenfestsetzung',
}

/**
 * Die Zahlungslage einer Akte - eine Spalte, an der sich filtern und
 * sortieren laesst. Die Reihenfolge ist die der Dringlichkeit.
 */
export const LAGEN = [
  'faellig',
  'offen',
  'erstattung_laeuft',
  'fremdgeld_offen',
  'guthaben',
  'nicht_berechnet',
  'bezahlt',
  'ohne_abrechnung',
] as const
export type Lage = (typeof LAGEN)[number]

export const LAGE_TEXT: Record<string, string> = {
  faellig: 'fällig',
  offen: 'offen',
  erstattung_laeuft: 'Erstattung läuft',
  fremdgeld_offen: 'Fremdgeld',
  guthaben: 'Guthaben',
  nicht_berechnet: 'nicht berechnet',
  bezahlt: 'bezahlt',
  ohne_abrechnung: 'ohne Abrechnung',
}

const LAGE_TON: Record<string, 'neutral' | 'akzent' | 'warn' | 'gefahr' | 'gut'> = {
  faellig: 'gefahr',
  offen: 'warn',
  erstattung_laeuft: 'akzent',
  fremdgeld_offen: 'akzent',
  guthaben: 'akzent',
  nicht_berechnet: 'neutral',
  bezahlt: 'gut',
  ohne_abrechnung: 'neutral',
}

export function LageMarke({ lage }: { lage: string }) {
  return <Marke ton={LAGE_TON[lage] ?? 'neutral'}>{LAGE_TEXT[lage] ?? lage}</Marke>
}

/** Vorgang einer Buchung auf dem Aktenkonto. */
const VORGANG_TEXT: Record<string, string> = {
  rechnungsstellung: 'Rechnung',
  zahlung: 'Zahlung',
  anderkonto: 'Anderkonto',
  auslage: 'Auslage',
  umbuchung: 'Umbuchung',
}

/* --- Betraege ------------------------------------------------------------ */

/** Ein Betrag, dessen Vorzeichen man sehen soll. */
export function Betrag({
  wert,
  null_als = '—',
}: {
  wert: number | string | null | undefined
  null_als?: string
}) {
  const n = wert === null || wert === undefined || wert === '' ? null : Number(wert)
  if (n === null || isNaN(n)) return <span style={{ color: 'var(--tinte-schwach)' }}>{null_als}</span>
  if (Math.abs(n) < 0.005) return <span style={{ color: 'var(--tinte-schwach)' }}>{null_als}</span>
  return (
    <span style={{ color: n < 0 ? 'var(--gefahr)' : undefined, whiteSpace: 'nowrap' }}>
      {geld(n)}
    </span>
  )
}

/** Eine Zahl mit Beschriftung, fuer die Kopfzeile des Kontos. */
function Posten({
  titel,
  wert,
  hinweis,
  ton,
}: {
  titel: string
  wert: ReactNode
  hinweis?: ReactNode
  ton?: 'gefahr' | 'warn' | 'gut'
}) {
  const farbe =
    ton === 'gefahr'
      ? 'var(--gefahr)'
      : ton === 'warn'
        ? 'var(--warn)'
        : ton === 'gut'
          ? 'var(--gut)'
          : undefined
  return (
    <div>
      <div style={{ fontSize: '0.78rem', color: 'var(--tinte-leise)', marginBottom: 2 }}>
        {titel}
      </div>
      <div style={{ fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums', color: farbe }}>
        {wert}
      </div>
      {hinweis !== undefined && (
        <div style={{ fontSize: '0.78rem', color: 'var(--tinte-leise)', marginTop: 2 }}>
          {hinweis}
        </div>
      )}
    </div>
  )
}

/* --- Das Aktenkonto einer Akte ------------------------------------------- */

export function useKonto(akteId: string) {
  const konto = useAbfrage<any>(
    () =>
      supabase.from('akte_konto').select('*').eq('akte_id', akteId).maybeSingle() as never,
    [akteId],
  )
  const rechnungen = useAbfrage<any[]>(
    () =>
      supabase
        .from('rechnung_stand')
        .select('*')
        .eq('akte_id', akteId)
        .order('datum', { ascending: false }) as never,
    [akteId],
  )
  const buchungen = useAbfrage<any[]>(
    () =>
      supabase
        .from('aktenbuchung')
        .select('*')
        .eq('akte_id', akteId)
        .order('buchungsdatum', { ascending: false })
        .limit(300) as never,
    [akteId],
  )
  return { konto, rechnungen, buchungen }
}

/**
 * Das Aktenkonto, wie es in der Akte steht: oben die Summen, darunter die
 * Rechnungen mit ihrem Stand, darunter die Buchungen.
 *
 * Das Fremdgeld steht bewusst eigens und nicht in einer Summe mit dem
 * Honorar: es ist nach § 4 BORA treuhaenderisch gehalten und gehoert nicht
 * zum Kanzleivermoegen.
 */
export function Aktenkonto({ daten }: { daten: ReturnType<typeof useKonto> }) {
  const { konto, rechnungen, buchungen } = daten

  if (konto.laedt) return <Lade was="Aktenkonto" />
  if (konto.fehler) return <FehlerMeldung text={konto.fehler} erneut={konto.neuLaden} />
  const k = konto.daten
  if (!k) return <Leer titel="Kein Aktenkonto" />

  const offen = Number(k.offen ?? 0)
  const faellig = Number(k.faellig ?? 0)
  const fremd = Number(k.fremdgeld_saldo ?? 0)
  const zuKlaeren = (rechnungen.daten ?? []).filter((r) => r.zu_klaeren)

  return (
    <>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))',
          gap: 18,
          padding: '14px 15px',
          borderBottom: '1px solid var(--linie)',
        }}
      >
        <Posten titel="Berechnet" wert={<Betrag wert={k.berechnet} null_als="0,00 €" />} />
        <Posten titel="Gezahlt" wert={<Betrag wert={k.gezahlt} null_als="0,00 €" />} />
        <Posten
          titel="Offen"
          wert={<Betrag wert={offen} null_als="0,00 €" />}
          ton={offen > 0.005 ? 'warn' : 'gut'}
          hinweis={
            faellig > 0.005 ? (
              <>
                davon fällig: {geld(faellig)}
                {k.tage_ueberfaellig != null && ` · seit ${zahl(k.tage_ueberfaellig)} Tagen`}
              </>
            ) : offen > 0.005 ? (
              'noch nicht fällig'
            ) : (
              'ausgeglichen'
            )
          }
        />
        <Posten
          titel="Fremdgeld"
          wert={<Betrag wert={fremd} null_als="0,00 €" />}
          ton={Math.abs(fremd) > 0.005 ? 'gefahr' : undefined}
          hinweis={
            Math.abs(fremd) > 0.005 ? 'treuhänderisch, § 4 BORA' : 'kein Fremdgeld'
          }
        />
        <Posten
          titel="Lage"
          wert={<LageMarke lage={k.zahlungslage} />}
          hinweis={`${zahl(k.rechnungen)} Abrechnungen · ${zahl(k.buchungen)} Buchungen`}
        />
      </div>

      {zuKlaeren.length > 0 && (
        <div
          style={{
            padding: '10px 15px',
            background: 'color-mix(in srgb, var(--warn) 9%, transparent)',
            borderBottom: '1px solid var(--linie)',
            fontSize: '0.84rem',
          }}
        >
          <strong>{zuKlaeren.length === 1 ? 'Eine Abrechnung ist' : `${zuKlaeren.length} Abrechnungen sind`} zu klären.</strong>{' '}
          Der im Altsystem gebuchte Stand passt nicht zu den zugeordneten Zahlungen.
        </div>
      )}

      <div style={{ padding: '4px 15px 2px' }}>
        <h3 style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)', margin: '10px 0 4px' }}>
          Abrechnungen
        </h3>
      </div>
      {rechnungen.laedt ? (
        <Lade was="Abrechnungen" />
      ) : (
        <Tabelle
          zeilen={rechnungen.daten ?? []}
          schluessel={(r) => r.id}
          leerTitel="Noch nichts abgerechnet"
          leerText="Zu dieser Akte ist keine Rechnung geschrieben."
          spalten={[
            {
              kopf: 'Datum',
              breite: '96px',
              zelle: (r) => datum(r.datum),
            },
            {
              kopf: 'Nummer',
              art: 'fest',
              breite: '110px',
              zelle: (r) => r.rechnungsnummer,
            },
            {
              kopf: 'Art',
              breite: '150px',
              zelle: (r) =>
                // Entwuerfe und in einem Kostenfestsetzungsantrag geltend
                // gemachte Kosten stehen weiter in der Akte, zaehlen aber
                // nirgends mit - das muss man ihnen ansehen.
                r.kein_honorar ? (
                  <span title="Entwurf oder über Kostenfestsetzung geltend gemacht – zählt nicht als Honorar">
                    <Marke>kein Honorar</Marke>
                  </span>
                ) : r.art === 'rechnung' ? (
                  <span style={{ color: 'var(--tinte-leise)' }}>Rechnung</span>
                ) : (
                  <Marke>{ART_TEXT[r.art] ?? r.art}</Marke>
                ),
            },
            {
              kopf: 'Betrag',
              art: 'zahl',
              breite: '110px',
              zelle: (r) =>
                r.kein_honorar ? (
                  <span style={{ color: 'var(--tinte-schwach)' }}>
                    ({geld(r.bruttobetrag)})
                  </span>
                ) : (
                  <Betrag wert={r.bruttobetrag} />
                ),
            },
            {
              kopf: 'Gezahlt',
              art: 'zahl',
              breite: '126px',
              // Ein blosser Strich verschweigt zu viel: eine Rechnung kann
              // bezahlt und durch den Kontoauszug belegt sein, ohne dass
              // Altsystem die Zahlung je zugeordnet hat.
              zelle: (r) =>
                Number(r.gezahlt) > 0.005 ? (
                  <span title={`${zahl(r.zahlungen)} Zahlung(en) zugeordnet`}>
                    <Betrag wert={r.gezahlt} />
                  </span>
                ) : Number(r.belegt) > 0.005 ? (
                  <span title="Durch Kontoauszug belegt, im Altsystem aber keiner Rechnung zugeordnet">
                    <Betrag wert={r.belegt} />
                    <div style={{ fontSize: '0.72rem', color: 'var(--tinte-leise)' }}>
                      laut Kontoauszug
                    </div>
                  </span>
                ) : r.zahlungsstand === 'bezahlt' ? (
                  <span
                    style={{ color: 'var(--warn)' }}
                    title="Als bezahlt gebucht, aber weder zugeordnet noch belegt"
                  >
                    ohne Nachweis
                  </span>
                ) : (
                  <span style={{ color: 'var(--tinte-schwach)' }}>—</span>
                ),
            },
            {
              kopf: 'Offen',
              art: 'zahl',
              breite: '110px',
              zelle: (r) =>
                r.ist_forderung ? (
                  <strong style={{ color: r.ist_faellig ? 'var(--gefahr)' : undefined }}>
                    {geld(r.offen)}
                  </strong>
                ) : (
                  <span style={{ color: 'var(--tinte-schwach)' }}>—</span>
                ),
            },
            {
              kopf: 'Stand',
              breite: '150px',
              zelle: (r) => (
                <>
                  <StandMarke stand={r.zahlungsstand} />
                  {r.ist_faellig && r.tage_ueberfaellig > 0 && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--gefahr)' }}>
                      seit {zahl(r.tage_ueberfaellig)} Tagen fällig
                    </div>
                  )}
                  {r.zu_klaeren && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--tinte-leise)' }}>
                      {r.zu_klaeren}
                    </div>
                  )}
                </>
              ),
            },
          ]}
        />
      )}

      <div style={{ padding: '4px 15px 2px' }}>
        <h3 style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)', margin: '14px 0 4px' }}>
          Buchungen
        </h3>
      </div>
      {buchungen.laedt ? (
        <Lade was="Buchungen" />
      ) : (
        <Tabelle
          zeilen={buchungen.daten ?? []}
          schluessel={(b) => b.id}
          leerTitel="Keine Buchungen"
          leerText="Auf diesem Aktenkonto wurde nichts gebucht."
          spalten={[
            { kopf: 'Datum', breite: '96px', zelle: (b) => datum(b.buchungsdatum) },
            {
              kopf: 'Vorgang',
              breite: '116px',
              zelle: (b) => (
                <Marke ton={b.vorgang === 'anderkonto' ? 'akzent' : 'neutral'}>
                  {VORGANG_TEXT[b.vorgang] ?? b.vorgang}
                </Marke>
              ),
            },
            {
              kopf: 'Text',
              zelle: (b) => b.buchungstext ?? <i>ohne Text</i>,
            },
            {
              kopf: 'Honorar',
              art: 'zahl',
              breite: '104px',
              zelle: (b) => <Betrag wert={b.anteil_honorar} />,
            },
            {
              kopf: 'Auslagen',
              art: 'zahl',
              breite: '104px',
              zelle: (b) => <Betrag wert={b.anteil_auslagen} />,
            },
            {
              kopf: 'Fremdgeld',
              art: 'zahl',
              breite: '104px',
              zelle: (b) => (
                <Betrag
                  wert={
                    b.vorgang === 'anderkonto' && !Number(b.anteil_fremdgeld ?? 0)
                      ? b.betrag
                      : b.anteil_fremdgeld
                  }
                />
              ),
            },
            {
              kopf: 'Betrag',
              art: 'zahl',
              breite: '110px',
              zelle: (b) => <Betrag wert={b.betrag} />,
            },
          ]}
        />
      )}
    </>
  )
}

/* --- Fremdgeld, kanzleiweit --------------------------------------------- */

export function FremdgeldTafel() {
  const fremd = useAbfrage<any[]>(
    () =>
      supabase
        .from('fremdgeldsaldo')
        .select('*')
        .order('saldo', { ascending: false }) as never,
    [],
  )
  const summe = (fremd.daten ?? []).reduce((s, f) => s + Number(f.saldo ?? 0), 0)

  return (
    <Tafel
      titel="Fremdgeld"
      werkzeug={
        <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
          {geld(summe)} auf {zahl(fremd.daten?.length ?? 0)} Akten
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
        Geld, das der Kanzlei nicht gehört. Nach § 4 BORA unverzüglich
        weiterzuleiten und getrennt zu halten.
      </p>
      {fremd.laedt ? (
        <Lade was="Fremdgeld" />
      ) : (
        <Tabelle
          zeilen={fremd.daten ?? []}
          schluessel={(f) => f.akte_id}
          leerTitel="Kein Fremdgeld"
          leerText="Auf keiner Akte liegt ein Fremdgeldbestand."
          spalten={[
            {
              kopf: 'Aktenzeichen',
              art: 'fest',
              breite: '130px',
              zelle: (f) => <Link to={`/akten/${f.akte_id}`}>{f.aktenzeichen}</Link>,
            },
            { kopf: 'Rubrum', zelle: (f) => f.rubrum ?? <i>ohne Rubrum</i> },
            {
              kopf: 'Letzte Buchung',
              breite: '116px',
              zelle: (f) => datum(f.letzte_buchung),
            },
            {
              kopf: 'Saldo',
              art: 'zahl',
              breite: '120px',
              zelle: (f) => <strong>{geld(f.saldo)}</strong>,
            },
          ]}
        />
      )}
    </Tafel>
  )
}
