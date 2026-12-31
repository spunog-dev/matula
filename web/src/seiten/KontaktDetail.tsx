import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAbfrage } from '../lib/abfrage'
import { useStammdaten } from '../lib/stammdaten'
import { useState } from 'react'
import { FehlerMeldung, Lade, Leer, Marke, Tafel } from '../bausteine/Bausteine'
import { Tabelle } from '../bausteine/Tabelle'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { KontaktForm } from '../formulare/KontaktForm'
import { BeziehungForm, beziehungName } from '../formulare/BeziehungForm'
import { StatusMarke } from './Uebersicht'
import { datum, kontaktname } from '../lib/format'

const WEG_TEXT: Record<string, string> = {
  telefon: 'Telefon',
  mobil: 'Mobil',
  fax: 'Fax',
  email: 'E-Mail',
  web: 'Web',
  bea: 'beA',
  sonstiges: 'Sonstiges',
}

export function KontaktDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { rollen } = useStammdaten()
  const [bearbeiten, setBearbeiten] = useState(false)
  const [ausblenden, setAusblenden] = useState(false)
  const [neueBeziehung, setNeueBeziehung] = useState(false)

  const kontakt = useAbfrage<any>(
    () =>
      supabase
        .from('kontakt')
        .select('*, anschrift(*), kontaktweg(*), bankverbindung(*)')
        .eq('id', id)
        .maybeSingle() as never,
    [id],
  )

  // Zugehoerigkeiten in beide Richtungen: bei einer Person die
  // Organisationen, bei einer Organisation die Personen.
  const beziehungen = useAbfrage<any[]>(
    () =>
      supabase
        .from('kontaktbeziehung_sicht')
        .select('*')
        .or(`person_id.eq.${id},organisation_id.eq.${id}`)
        .order('position', { nullsFirst: false }) as never,
    [id],
  )

  const akten = useAbfrage<any[]>(
    () =>
      supabase
        .from('akte_beteiligung')
        .select('id, rolle_id, eigenes_az, akte:akte_id(id, aktenzeichen, rubrum, status, angelegt_am)')
        .eq('kontakt_id', id)
        .limit(200) as never,
    [id],
  )

  if (kontakt.laedt) return <Lade was="Kontakt" />
  if (kontakt.fehler) return <FehlerMeldung text={kontakt.fehler} erneut={kontakt.neuLaden} />
  if (!kontakt.daten) return <Leer titel="Kontakt nicht gefunden" />

  const k = kontakt.daten
  const istFirma = k.typ === 'organisation'
  const anschriften = [...(k.anschrift ?? [])].sort(
    (a: any, b: any) => Number(b.ist_standard) - Number(a.ist_standard),
  )

  return (
    <>
      <div className="kopf">
        <div style={{ minWidth: 0 }}>
          <p style={{ fontSize: '0.84rem', color: 'var(--tinte-leise)', margin: '0 0 2px' }}>
            <Link to="/kontakte">Kontakte</Link>
          </p>
          <h1>{kontaktname(k)}</h1>
          <p className="unterzeile">
            {k.typ === 'organisation' ? 'Organisation' : 'Natürliche Person'}
            {k.geburtsdatum && ` · geboren ${datum(k.geburtsdatum)}`}
            {k.beruf && ` · ${k.beruf}`}
            {k.registernummer && ` · ${k.registergericht ?? ''} ${k.registernummer}`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="knopf" onClick={() => setBearbeiten(true)}>
            Bearbeiten
          </button>
          <button
            type="button"
            className="knopf"
            style={{ color: 'var(--gefahr)' }}
            onClick={() => setAusblenden(true)}
          >
            Ausblenden
          </button>
        </div>
      </div>

      <div className="spalten">
        <div>
          <Tafel titel="Akten" werkzeug={<span style={{ fontSize: '0.82rem', color: 'var(--tinte-leise)' }}>
            {akten.daten?.length ?? 0} Beteiligungen
          </span>}>
            {akten.laedt ? (
              <Lade was="Akten" />
            ) : (
              <Tabelle
                zeilen={(akten.daten ?? []).filter((b) => b.akte)}
                schluessel={(b) => b.id}
                leerTitel="An keiner Akte beteiligt"
                spalten={[
                  {
                    kopf: 'Aktenzeichen',
                    art: 'fest',
                    breite: '130px',
                    zelle: (b) => <Link to={`/akten/${b.akte.id}`}>{b.akte.aktenzeichen}</Link>,
                  },
                  { kopf: 'Rubrum', zelle: (b) => b.akte.rubrum ?? <i>ohne Rubrum</i> },
                  {
                    kopf: 'Als',
                    breite: '170px',
                    zelle: (b) => (
                      <Marke ton={rollen[b.rolle_id]?.gegenseite ? 'warn' : 'neutral'}>
                        {rollen[b.rolle_id]?.bezeichnung ?? '—'}
                      </Marke>
                    ),
                  },
                  {
                    kopf: 'Status',
                    breite: '140px',
                    zelle: (b) => <StatusMarke status={b.akte.status} />,
                  },
                ]}
              />
            )}
          </Tafel>

          {k.notizen && (
            <Tafel titel="Notizen" gepolstert>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: '0.88rem' }}>{k.notizen}</p>
            </Tafel>
          )}
        </div>

        <div>
          <Tafel
            titel={istFirma ? 'Personen' : 'Gehört zu'}
            werkzeug={
              <button
                type="button"
                className="knopf schlicht"
                style={{ color: 'var(--akzent)' }}
                onClick={() => setNeueBeziehung(true)}
              >
                + hinzufügen
              </button>
            }
            gepolstert
          >
            {beziehungen.laedt ? (
              <Lade was="Zugehörigkeiten" />
            ) : (beziehungen.daten?.length ?? 0) === 0 ? (
              <Leer
                titel={istFirma ? 'Keine Personen hinterlegt' : 'Keine Zugehörigkeit'}
                text={
                  istFirma
                    ? 'Geschäftsführung, Ansprechpartner, Vorstand.'
                    : 'Zu welcher Kanzlei oder Firma gehört dieser Kontakt?'
                }
              />
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
                {beziehungen.daten!.map((b) => {
                  // Die jeweils andere Seite zeigen.
                  const andere = b.person_id === k.id ? 'org' : 'person'
                  const zielId = b.person_id === k.id ? b.organisation_id : b.person_id
                  return (
                    <li
                      key={b.id}
                      style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}
                    >
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <Link to={`/kontakte/${zielId}`}>
                          {beziehungName(b, andere as 'person' | 'org')}
                        </Link>
                        {(b.position || b.abteilung) && (
                          <div
                            style={{ fontSize: '0.8rem', color: 'var(--tinte-leise)' }}
                          >
                            {[b.position, b.abteilung].filter(Boolean).join(' · ')}
                            {b.bis && ` · ausgeschieden ${datum(b.bis)}`}
                          </div>
                        )}
                      </span>
                      {b.bis && <Marke>ehemalig</Marke>}
                      <button
                        type="button"
                        className="knopf schlicht"
                        style={{ color: 'var(--gefahr)', padding: '0 4px' }}
                        aria-label="Zugehörigkeit entfernen"
                        onClick={async () => {
                          await supabase.from('kontaktbeziehung').delete().eq('id', b.id)
                          beziehungen.neuLaden()
                        }}
                      >
                        ×
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </Tafel>

          <Tafel titel="Anschrift" gepolstert>
            {anschriften.length === 0 ? (
              <Leer titel="Keine Anschrift" />
            ) : (
              anschriften.map((a: any) => (
                <div className="rollengruppe" key={a.id}>
                  <h3>
                    {a.ist_standard ? 'Standard' : 'Weitere'}
                    {a.bemerkung ? ` · ${a.bemerkung}` : ''}
                  </h3>
                  <div style={{ fontSize: '0.88rem' }}>
                    {a.zusatz && <div>{a.zusatz}</div>}
                    {a.strasse && <div>{a.strasse}</div>}
                    {a.postfach && <div>Postfach {a.postfach}</div>}
                    <div>{[a.plz, a.ort].filter(Boolean).join(' ')}</div>
                    {a.land && a.land !== 'DE' && <div>{a.land}</div>}
                  </div>
                </div>
              ))
            )}
          </Tafel>

          <Tafel titel="Erreichbarkeit" gepolstert>
            {(k.kontaktweg ?? []).length === 0 ? (
              <Leer titel="Kein Kontaktweg hinterlegt" />
            ) : (
              <dl className="felder">
                {[...k.kontaktweg]
                  .sort((a: any, b: any) => Number(b.ist_standard) - Number(a.ist_standard))
                  .map((w: any) => (
                    <div key={w.id} style={{ display: 'contents' }}>
                      <dt>{WEG_TEXT[w.typ] ?? w.typ}</dt>
                      <dd>
                        {w.typ === 'email' || w.typ === 'web' ? (
                          <a
                            href={w.typ === 'email' ? `mailto:${w.wert}` : w.wert}
                            target={w.typ === 'web' ? '_blank' : undefined}
                            rel="noreferrer"
                          >
                            {w.wert}
                          </a>
                        ) : (
                          w.wert
                        )}
                        {w.bezeichnung && (
                          <span style={{ color: 'var(--tinte-schwach)' }}> · {w.bezeichnung}</span>
                        )}
                      </dd>
                    </div>
                  ))}
              </dl>
            )}
          </Tafel>

          {(k.bankverbindung ?? []).length > 0 && (
            <Tafel titel="Bankverbindung" gepolstert>
              <dl className="felder">
                {k.bankverbindung.map((b: any) => (
                  <div key={b.id} style={{ display: 'contents' }}>
                    <dt>{b.bankname ?? 'IBAN'}</dt>
                    <dd style={{ fontFamily: 'var(--schrift-fest)', fontSize: '0.82rem' }}>
                      {b.iban ?? '—'}
                    </dd>
                  </div>
                ))}
              </dl>
            </Tafel>
          )}
        </div>
      </div>

      {neueBeziehung && (
        <BeziehungForm
          kontakt={{ id: k.id, typ: k.typ }}
          seite={istFirma ? 'organisation' : 'person'}
          schliessen={() => setNeueBeziehung(false)}
          fertig={() => {
            setNeueBeziehung(false)
            beziehungen.neuLaden()
          }}
        />
      )}

      {bearbeiten && (
        <KontaktForm
          kontakt={k}
          schliessen={() => setBearbeiten(false)}
          fertig={() => {
            setBearbeiten(false)
            kontakt.neuLaden()
          }}
        />
      )}

      {ausblenden && (
        <LoeschDialog
          titel="Kontakt ausblenden"
          was={
            <>
              <strong>{kontaktname(k)}</strong> verschwindet aus der Kontaktliste.
            </>
          }
          hinweis={
            <>
              Der Kontakt bleibt in den{' '}
              {(akten.daten ?? []).filter((b) => b.akte).length} Akten sichtbar, an denen
              er beteiligt ist – ein Rubrum soll nicht unvollständig werden. Rückgängig
              machen lässt sich das, indem der Kontakt erneut angelegt wird.
            </>
          }
          knopfText="Ausblenden"
          ausfuehren={async () => {
            const { error } = await supabase
              .from('kontakt')
              .update({ geloescht_am: new Date().toISOString() })
              .eq('id', k.id)
            if (!error) navigate('/kontakte')
            return { error: error ? { message: error.message } : null }
          }}
          schliessen={() => setAusblenden(false)}
        />
      )}
    </>
  )
}
