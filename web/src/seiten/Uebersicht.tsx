import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { useSitzung } from '../anmeldung/Sitzung'
import { Kachel, Lade, Marke, Tafel, FehlerMeldung, Leer } from '../bausteine/Bausteine'
import { Aktionsleiste } from '../bausteine/Aktionsleiste'
import {
  ALLE_ARTEN,
  ArtFilter,
  EintragsListe,
  useEintraege,
  zaehlen,
  type Art,
  eintragErledigen,
  type Eintrag,
} from '../bausteine/Kalender'
import { EintragOeffnen } from '../formulare/EintragOeffnen'
import { Posteingang } from './Posteingang'
import { geld, relativ, zahl } from '../lib/format'

const heuteISO = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD, lokal
const plusTage = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE')

export function Uebersicht() {
  const { mitarbeiter } = useSitzung()
  const heute = heuteISO()

  const kennzahlen = useAbfrage(
    async () => {
      const [post, fristenWoche, fristenAlt, wv, termineHeute, inArbeit, konto] = await Promise.all([
        supabase
          .from('nachricht')
          .select('*', { count: 'exact', head: true })
          .eq('richtung', 'eingang')
          .is('gesichtet_am', null),
        supabase
          .from('frist')
          .select('*', { count: 'exact', head: true })
          .is('erledigt_am', null)
          .is('geloescht_am', null)
          .lte('faellig_am', plusTage(7)),
        supabase
          .from('frist')
          .select('*', { count: 'exact', head: true })
          .is('erledigt_am', null)
          .is('geloescht_am', null)
          .lt('faellig_am', heute),
        supabase
          .from('aufgabe')
          .select('*', { count: 'exact', head: true })
          .is('erledigt_am', null)
          .is('geloescht_am', null)
          .lte('faellig_am', heute),
        supabase
          .from('termin')
          .select('*', { count: 'exact', head: true })
          .is('geloescht_am', null)
          .gte('beginnt_am', heute)
          .lt('beginnt_am', plusTage(1)),
        supabase
          .from('akte')
          .select('*', { count: 'exact', head: true })
          .is('geloescht_am', null)
          .in('status', ['neu', 'in_bearbeitung', 'entscheidungsreif']),
        // Offene Forderungen summiert die Datenbank nicht fuer uns - die
        // Zeilen sind wenige hundert, das Rechnen hier ist billiger als eine
        // weitere Sicht.
        // Ohne Filter auf den Status: eine Forderung aus einer abgelegten
        // Akte ist nicht erledigt, nur weil die Akte es ist.
        supabase.from('akte_konto').select('offen, faellig').gt('offen', 0.005),
      ])
      const fehler =
        post.error ?? fristenWoche.error ?? fristenAlt.error ?? wv.error ??
        termineHeute.error ?? inArbeit.error ?? konto.error
      const zeilen = (konto.data ?? []) as { offen: string; faellig: string }[]
      return {
        data: {
          posteingang: post.count ?? 0,
          fristenWoche: fristenWoche.count ?? 0,
          fristenUeberfaellig: fristenAlt.count ?? 0,
          wiedervorlagen: wv.count ?? 0,
          termineHeute: termineHeute.count ?? 0,
          inArbeit: inArbeit.count ?? 0,
          offen: zeilen.reduce((s, z) => s + Number(z.offen ?? 0), 0),
          faellig: zeilen.reduce((s, z) => s + Number(z.faellig ?? 0), 0),
          offeneAkten: zeilen.filter((z) => Number(z.offen) > 0.005).length,
        },
        error: fehler,
      }
    },
    [heute],
  )

  // Dieselbe Mechanik wie im Kalender und in der Akte - die Unterscheidung
  // der drei Arten steht an einer Stelle, in bausteine/Kalender.tsx.
  // Zu erledigen ist, was offen und faellig ist - rueckwirkend ohne
  // Grenze. Termine dagegen nur ab heute: ein vergangener Termin ist vorbei,
  // nicht ueberfaellig.
  const tag = useEintraege({
    bis: heute,
    termineAb: heute,
    nurOffene: true,
    grenze: 60,
  })
  const [arten, setArten] = useState<Art[]>(ALLE_ARTEN)
  const [offen, setOffen] = useState<Eintrag | null>(null)

  const zuletzt = useAbfrage<any[]>(
    () =>
      supabase
        .from('akte_arbeitsstand')
        .select(
          'id, aktenzeichen, rubrum, status, letzte_bewegung, offene_fristen,' +
            ' offene_aufgaben, naechste_frist',
        )
        .neq('status', 'abgelegt')
        .order('letzte_bewegung', { ascending: false, nullsFirst: false })
        .limit(10) as never,
    [],
  )

  const k = kennzahlen.daten

  return (
    <>
      <div className="kopf">
        <div>
          <h1>Guten Tag, {mitarbeiter?.name?.split(' ')[0] ?? 'willkommen'}</h1>
          <p className="unterzeile">
            {new Intl.DateTimeFormat('de-DE', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            }).format(new Date())}
          </p>
        </div>
        <SchnellSuche />
      </div>

      <Aktionsleiste
        nachAenderung={() => {
          kennzahlen.neuLaden()
          tag.neuLaden()
          zuletzt.neuLaden()
        }}
      />

      {kennzahlen.fehler && (
        <Tafel>
          <FehlerMeldung text={kennzahlen.fehler} erneut={kennzahlen.neuLaden} />
        </Tafel>
      )}

      <div className="kacheln">
        <Kachel
          titel="Posteingang"
          wert={k ? zahl(k.posteingang) : '…'}
          fuss="noch nicht gesichtet"
          ton={k && k.posteingang > 0 ? 'warn' : undefined}
        />
        <Kachel
          titel="Fristen"
          wert={k ? zahl(k.fristenWoche) : '…'}
          fuss={
            k && k.fristenUeberfaellig > 0
              ? `${zahl(k.fristenUeberfaellig)} davon überfällig`
              : 'in den nächsten 7 Tagen'
          }
          ton={k && k.fristenUeberfaellig > 0 ? 'gefahr' : undefined}
        />
        <Kachel
          titel="Wiedervorlagen"
          wert={k ? zahl(k.wiedervorlagen) : '…'}
          fuss="heute oder früher fällig"
          ton={k && k.wiedervorlagen > 0 ? 'warn' : undefined}
        />
        <Kachel
          titel="Termine heute"
          wert={k ? zahl(k.termineHeute) : '…'}
          fuss="im Kalender"
          nach="/termine"
        />
        <Kachel
          titel="Akten in Arbeit"
          wert={k ? zahl(k.inArbeit) : '…'}
          fuss="nicht wartend, nicht abgelegt"
          nach="/akten"
        />
        <Kachel
          titel="Offene Forderungen"
          wert={k ? geld(k.offen) : '…'}
          fuss={
            k && k.faellig > 0
              ? `${geld(k.faellig)} davon fällig`
              : k
                ? `auf ${zahl(k.offeneAkten)} Akten`
                : ''
          }
          ton={k && k.faellig > 0 ? 'gefahr' : k && k.offen > 0 ? 'warn' : undefined}
          nach="/forderungen"
        />
      </div>

      <div className="spalten">
        <div>
          <Tafel
            titel={
              <ArtFilter
                gewaehlt={arten}
                setzen={setArten}
                zaehler={zaehlen(tag.daten ?? [])}
              />
            }
            werkzeug={
              <span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
                heute und überfällig
              </span>
            }
          >
            {tag.laedt ? (
              <Lade was="Tagesliste" />
            ) : tag.fehler ? (
              <FehlerMeldung text={tag.fehler} erneut={tag.neuLaden} />
            ) : (
              <EintragsListe
                eintraege={(tag.daten ?? []).filter((e) => arten.includes(e.art))}
                oeffnen={setOffen}
                erledigen={async (e) => {
                  await eintragErledigen(e)
                  tag.neuLaden()
                  kennzahlen.neuLaden()
                }}
                leerTitel="Nichts für heute"
                leerText="Keine fälligen Fristen, keine Termine, keine Wiedervorlagen."
              />
            )}
          </Tafel>

          <Posteingang />
        </div>

        <Tafel titel="Zuletzt bewegt" werkzeug={<Link to="/akten">Alle Akten</Link>}>
          {zuletzt.laedt ? (
            <Lade was="Akten" />
          ) : zuletzt.fehler ? (
            <FehlerMeldung text={zuletzt.fehler} erneut={zuletzt.neuLaden} />
          ) : (zuletzt.daten?.length ?? 0) === 0 ? (
            <Leer titel="Keine Akte in Arbeit" />
          ) : (
            <ul className="zeitstrahl" style={{ padding: '4px 15px' }}>
              {zuletzt.daten!.map((a) => (
                <li key={a.id} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
                  <span className="was">
                    <Link to={`/akten/${a.id}`} style={{ fontWeight: 700 }}>
                      {a.aktenzeichen}
                    </Link>{' '}
                    <StatusMarke status={a.status} />
                    <div className="notiz">{a.rubrum ?? <i>ohne Rubrum</i>}</div>
                    <div className="notiz">
                      {a.letzte_bewegung
                        ? `zuletzt ${relativ(a.letzte_bewegung)}`
                        : 'noch keine Bewegung'}
                      {a.offene_fristen > 0 && ` · ${a.offene_fristen} Fristen`}
                      {a.offene_aufgaben > 0 && ` · ${a.offene_aufgaben} Aufgaben`}
                    </div>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Tafel>
      </div>

      {offen && (
        <EintragOeffnen
          eintrag={offen}
          schliessen={() => setOffen(null)}
          fertig={() => {
            setOffen(null)
            tag.neuLaden()
            kennzahlen.neuLaden()
          }}
        />
      )}
    </>
  )
}

/* --- Status ------------------------------------------------------------- */

export const STATUS_TEXT: Record<string, string> = {
  neu: 'neu',
  in_bearbeitung: 'in Bearbeitung',
  wartet: 'wartet',
  entscheidungsreif: 'entscheidungsreif',
  abzurechnen: 'abzurechnen',
  zahlung_offen: 'Zahlung offen',
  ablagereif: 'ablagereif',
  abgelegt: 'abgelegt',
}

const STATUS_TON: Record<string, 'neutral' | 'akzent' | 'warn' | 'gut'> = {
  entscheidungsreif: 'warn',
  abzurechnen: 'warn',
  zahlung_offen: 'warn',
  // Alles berechnet, alles bezahlt - hier ist nichts mehr zu tun als abzulegen.
  ablagereif: 'gut',
  abgelegt: 'neutral',
  wartet: 'neutral',
}

export function StatusMarke({ status }: { status: string }) {
  return (
    <Marke ton={STATUS_TON[status] ?? 'akzent'}>
      {STATUS_TEXT[status] ?? status}
    </Marke>
  )
}

/* --- Schnellsuche über Akten und Kontakte -------------------------------- */

function SchnellSuche() {
  const [text, setText] = useState('')
  const navigate = useNavigate()
  const ziel = useMemo(() => {
    const t = text.trim()
    if (!t) return null
    // Sieht es nach einem Aktenzeichen aus, geht es zu den Akten.
    return /\d/.test(t) ? `/akten?q=${encodeURIComponent(t)}` : `/kontakte?q=${encodeURIComponent(t)}`
  }, [text])

  return (
    <form
      className="suchfeld"
      style={{ width: 320, maxWidth: '100%' }}
      onSubmit={(e) => {
        e.preventDefault()
        if (ziel) navigate(ziel)
      }}
    >
      <input
        id="schnellsuche"
        type="search"
        value={text}
        placeholder="Akte oder Kontakt suchen …"
        aria-label="Akte oder Kontakt suchen"
        onChange={(e) => setText(e.target.value)}
      />
    </form>
  )
}
