import { useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Aktionsleiste } from '../bausteine/Aktionsleiste'
import { FehlerMeldung, Lade } from '../bausteine/Bausteine'
import { Dialog } from '../bausteine/Dialog'
import { EintragsListe, eintragErledigen, fristStreichen, useEintraege, type Eintrag } from '../bausteine/Kalender'
import { Aktenkonto, useKonto } from '../bausteine/Konto'
import { LoeschDialog } from '../bausteine/LoeschDialog'
import { Vorschau } from '../bausteine/Vorschau'
import { AblageForm } from '../formulare/AblageForm'
import { AkteForm } from '../formulare/AkteForm'
import { BeteiligtenForm } from '../formulare/BeteiligtenForm'
import { EintragOeffnen } from '../formulare/EintragOeffnen'
import { useAbfrage } from '../lib/abfrage'
import { inPapierkorb } from '../lib/dateien'
import { datum, geld, kontaktname } from '../lib/format'
import { useStammdaten } from '../lib/stammdaten'
import { supabase } from '../lib/supabase'
import { STATUS_TEXT } from '../seiten/Uebersicht'
import { ANLAESSE } from './logik'
import { useMelden } from './stand'
import type { Treffer } from './Suche'
import { ABSENDER, Fundstelle, Kopf, Nichts, Wahl, heute, noch, tag, uhrzeit, type Absender } from './teile'

type Dok = {
  zuordnung_id: string; dokument_id: string; dateiname: string; endung: string | null; mime_typ: string | null; groesse_bytes: number | null
  pfad_original: string | null; storage_schluessel: string | null; fach: string | null; art: string; betreff: string | null; zeitpunkt: string; von: Absender | null
}
type Kontakt = NonNullable<Parameters<typeof kontaktname>[0]> & {
  id: string
  anschrift: { strasse: string | null; plz: string | null; ort: string | null; ist_standard: boolean }[]
  kontaktweg: { typ: string; wert: string; ist_standard: boolean }[]
}
type Beteiligung = { id: string; eigenes_az: string | null; rolle: { bezeichnung: string; gegenseite: boolean } | null; kontakt: Kontakt | null }
type Vorgang = { id: string; art: string; betreff: string | null; zeitpunkt: string; richtung: string | null; notiz_text: string | null; vorgang_dokument: { id: string; dokument: { dateiname: string } | null }[] }
type Blatt = 'dokumente' | 'fristen' | 'beteiligte' | 'verlauf' | 'geld'

const standard = <T extends { ist_standard: boolean }>(liste: T[]) => liste.find((x) => x.ist_standard) ?? liste[0]
const anschrift = (k: Kontakt) => { const a = standard(k.anschrift); return a && [a.strasse, [a.plz, a.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ') }
const weg = (k: Kontakt, ...typen: string[]) => standard(k.kontaktweg.filter((w) => typen.includes(w.typ)))?.wert
const istGericht = (b: Beteiligung) => /gericht/i.test(b.rolle?.bezeichnung ?? '') || ['Behörde', 'Staatsanwaltschaft'].includes(b.rolle?.bezeichnung ?? '')

export function AkteSeite() {
  const { id = '' } = useParams()
  return <Akte key={id} id={id} />
}

function Akte({ id }: { id: string }) {
  const melden = useMelden()
  const [params, setParams] = useSearchParams()
  const [runde, setRunde] = useState(0)
  const [offen, setOffen] = useState<'bearbeiten' | 'ablegen' | 'beteiligt' | 'rechner' | null>(null)
  const blatt = (params.get('blatt') ?? 'dokumente') as Blatt

  const akte = useAbfrage<any>(() => supabase.from('akte').select('*').eq('id', id).is('geloescht_am', null).maybeSingle() as never, [id, runde])
  const beteiligte = useAbfrage<Beteiligung[]>(
    () => supabase.from('akte_beteiligung')
      .select('id, eigenes_az, rolle:rolle_id(bezeichnung, gegenseite), kontakt:kontakt_id(id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname, anschrift(strasse, plz, ort, ist_standard), kontaktweg(typ, wert, ist_standard))')
      .eq('akte_id', id).order('rang', { nullsFirst: false }) as never,
    [id, runde],
  )
  const kalender = useEintraege({ akteId: id, grenze: 300, runde })
  const konto = useKonto(id)
  const neu = () => { setRunde((r) => r + 1); konto.konto.neuLaden(); konto.rechnungen.neuLaden() }

  if (akte.fehler) return <FehlerMeldung text={akte.fehler} erneut={akte.neuLaden} />
  if (!akte.daten) return akte.laedt ? <Lade was="Akte" /> : <Nichts titel="Diese Akte gibt es nicht" text="Vielleicht wurde sie gelöscht." zu="/akten" link="Zu den Akten" />
  const a = akte.daten
  const kurz = { id: a.id, aktenzeichen: a.aktenzeichen, rubrum: a.rubrum }
  const fertig = (text: string) => () => { setOffen(null); neu(); melden({ text }) }

  return (
    <>
      <Kopf titel={a.rubrum ?? a.aktenzeichen}>
        <div className="reihe">
          <Link className="neben" to={`/akten/${id}/brief`}>Brief schreiben</Link>
          <button type="button" className="neben" onClick={() => setOffen('bearbeiten')}>Akte bearbeiten</button>
          {a.status === 'abgelegt'
            ? <button type="button" className="neben" onClick={async () => { const { error } = await supabase.rpc('akte_zurueckholen', { p_akte: id }); melden({ text: error?.message ?? 'Akte aus dem Archiv geholt' }); neu() }}>Aus dem Archiv holen</button>
            : <button type="button" className="neben" onClick={() => setOffen('ablegen')}>Ablegen</button>}
        </div>
      </Kopf>
      <Aktenblatt a={a} beteiligte={beteiligte.daten ?? []} kalender={kalender.daten ?? []} konto={konto.konto.daten} />
      <div className="zeile">
        <Wahl name="Bereiche der Akte" wert={blatt} setze={(b) => setParams({ blatt: b }, { replace: true })} werte={[['dokumente', 'Dokumente'], ['fristen', 'Fristen und Termine'], ['beteiligte', 'Beteiligte'], ['verlauf', 'Verlauf'], ['geld', 'Geld']]} />
        <Aktionsleiste akte={kurz} ohne={['akte', 'kontakt']} nachAenderung={() => { neu(); melden({ text: 'Gespeichert' }) }} />
      </div>

      {blatt === 'dokumente' && <Dokumente id={id} runde={runde} />}
      {blatt === 'fristen' && <Fristen lage={kalender} neu={neu} rechnen={() => setOffen('rechner')} />}
      {blatt === 'beteiligte' && <Beteiligte lage={beteiligte} neu={neu} hinzu={() => setOffen('beteiligt')} />}
      {blatt === 'verlauf' && <Verlauf id={id} runde={runde} neu={neu} />}
      {blatt === 'geld' && <section className="karte"><Aktenkonto daten={konto} /></section>}

      {offen === 'bearbeiten' && <AkteForm akte={a} schliessen={() => setOffen(null)} fertig={fertig('Akte gespeichert')} />}
      {offen === 'ablegen' && <AblageForm akte={kurz} schliessen={() => setOffen(null)} fertig={fertig('Akte abgelegt')} />}
      {offen === 'beteiligt' && <BeteiligtenForm akteId={id} schliessen={() => setOffen(null)} fertig={fertig('Beteiligten hinzugefügt')} />}
      {offen === 'rechner' && <Fristenrechner akte={id} schliessen={() => setOffen(null)} fertig={fertig('Fristen eingetragen')} />}
    </>
  )
}

function Aktenblatt({ a, beteiligte, kalender, konto }: { a: any; beteiligte: Beteiligung[]; kalender: Eintrag[]; konto: any }) {
  const { referate, mitarbeiter } = useStammdaten()
  const rolle = (name: string) => beteiligte.filter((b) => b.rolle?.bezeichnung === name && b.kontakt)
  const [mandant, ...weitereMandanten] = rolle('Mandant')
  const gegner = rolle('Gegner')
  const anwalt = rolle('Gegenanwalt')[0]
  // Die höchste Instanz zuerst, das Beratungshilfegericht zuletzt, wie in kanzlei.akte_uebersicht.
  const rang = (b: Beteiligung) => (/^Beratungshilfe/.test(b.rolle!.bezeichnung) ? 0 : /^Gericht \d/.test(b.rolle!.bezeichnung) ? 2 : 1)
  const gericht = beteiligte.filter((b) => b.kontakt && istGericht(b)).sort((x, y) => rang(y) - rang(x) || y.rolle!.bezeichnung.localeCompare(x.rolle!.bezeichnung))[0]
  const anstehend = kalender.filter((e) => !e.erledigt && !e.gestrichen && e.wann && (e.art !== 'termin' || new Date(e.wann).toLocaleDateString('sv-SE') >= heute())).slice(0, 5)
  const feld = (name: string, wert?: ReactNode) => (wert ? <div><dt>{name}</dt><dd>{wert}</dd></div> : null)
  const name = (b: Beteiligung) => <Link to={`/kontakte/${b.kontakt!.id}`}>{kontaktname(b.kontakt)}</Link>
  const telefon = mandant && weg(mandant.kontakt!, 'telefon', 'mobil')
  const mail = mandant && weg(mandant.kontakt!, 'email')
  const geldstand = a.ohne_abrechnung ? 'wird nicht abgerechnet' : Number(konto?.offen) > 0.005 ? `${geld(konto.offen)} offen` : a.status === 'abzurechnen' ? 'abzurechnen' : 'nichts offen'

  return (
    <section className="karte aktenblatt" aria-label="Aktendaten">
      <div>
        <h2>Akte {a.aktenzeichen}</h2>
        <dl>
          {feld('Stand', STATUS_TEXT[a.status] ?? a.status)}
          {feld('Sache', a.gegenstand)}
          {feld('Referat', referate[a.referat_id]?.bezeichnung)}
          {feld('Bearbeiter', mitarbeiter[a.sachbearbeiter_id]?.name)}
          {feld('Streitwert', Number(a.streitwert) > 0 && geld(a.streitwert))}
          {feld('Angelegt', datum(a.angelegt_am))}
          {feld('Geld', geldstand)}
          {feld('Altes Zeichen', a.altzeichen !== a.aktenzeichen && a.altzeichen)}
          {feld('Notiz', a.notizen)}
        </dl>
      </div>
      <div>
        <h2>Mandant</h2>
        {mandant ? (
          <dl>
            {feld('Name', name(mandant))}
            {feld('Anschrift', anschrift(mandant.kontakt!))}
            {feld('Telefon', telefon && <a href={`tel:${telefon.replace(/[^\d+]/g, '')}`}>{telefon}</a>)}
            {feld('E-Mail', mail && <a href={`mailto:${mail}`}>{mail.split('@')[0]}<wbr />{mail.slice(mail.split('@')[0].length)}</a>)}
            {feld('Außerdem', weitereMandanten.length > 0 && weitereMandanten.map((b) => kontaktname(b.kontakt)).join(', '))}
          </dl>
        ) : <p className="leise">{a.bezeichnung_mandant ?? 'Nicht eingetragen'}</p>}
      </div>
      <div>
        <h2>Gegner</h2>
        {gegner.length ? (
          <dl>
            {gegner.map((b) => <div key={b.id}><dt>Name</dt><dd>{name(b)}{b.eigenes_az && <small>Zeichen {b.eigenes_az}</small>}</dd></div>)}
            {feld('Anwalt', anwalt && name(anwalt))}
            {feld('Zeichen', anwalt?.eigenes_az)}
          </dl>
        ) : <p className="leise">{a.bezeichnung_gegner ?? 'Nicht eingetragen'}</p>}
        <h2>Gericht oder Behörde</h2>
        {gericht ? <dl>{feld('Name', name(gericht))}{feld('Zeichen', gericht.eigenes_az)}</dl> : <p className="leise">Nicht eingetragen</p>}
      </div>
      <div>
        <h2>Fristen und Termine</h2>
        <dl>{anstehend.map((e) => <div key={e.schluessel}><dt>{tag(e.wann!)}</dt><dd>{e.titel}<small className={noch(e.wann!) === 'überfällig' && e.art !== 'termin' ? 'spaet' : ''}>{e.mitZeit ? `${uhrzeit(e.wann!)} Uhr${e.zusatz ? `, ${e.zusatz}` : ''}` : noch(e.wann!)}</small></dd></div>)}</dl>
        {!anstehend.length && <p className="leise">Nichts eingetragen</p>}
      </div>
    </section>
  )
}

function Dokumente({ id, runde }: { id: string; runde: number }) {
  const melden = useMelden()
  const [params, setParams] = useSearchParams()
  const [eigene, setEigene] = useState(0)
  const [weg, setWeg] = useState<Dok | null>(null)
  const q = params.get('q') ?? ''
  const doks = useAbfrage<Dok[]>(
    () => supabase.from('akte_dokument').select('zuordnung_id, dokument_id, dateiname, endung, mime_typ, groesse_bytes, pfad_original, storage_schluessel, fach, art, betreff, zeitpunkt, von').eq('akte_id', id).order('zeitpunkt', { ascending: false }).limit(1000) as never,
    [id, runde, eigene],
  )
  const treffer = useAbfrage<Treffer[]>(() => (q ? supabase.rpc('volltextsuche', { p_frage: q, p_akte: id, p_grenze: 100 }) : Promise.resolve({ data: null, error: null })) as never, [q, id, runde])
  const alle = doks.daten ?? []
  const dok = alle.find((d) => d.zuordnung_id === params.get('dok')) ?? alle[0]
  const waehle = (zuordnung: string) => {
    setParams(q ? { dok: zuordnung, q } : { dok: zuordnung }, { replace: true })
    document.getElementById('seite')?.scrollIntoView({ block: 'nearest' })
  }
  const zeile = (d: Dok, auszug?: string | null) => (
    <button key={d.zuordnung_id} type="button" className={d.von ?? ''} aria-pressed={d === dok} onClick={() => waehle(d.zuordnung_id)}>
      <i aria-hidden="true">{(d.endung ?? '').slice(0, 4)}</i>
      <span><b>{d.dateiname}</b><small>{[d.von && ABSENDER[d.von], datum(d.zeitpunkt)].filter(Boolean).join(', ')}</small>{auszug && <em><Fundstelle text={auszug} /></em>}</span>
    </button>
  )

  if (doks.fehler) return <FehlerMeldung text={doks.fehler} erneut={doks.neuLaden} />
  if (!doks.daten) return <Lade was="Dokumente" />
  return (
    <div className="akte">
      <section aria-label="Dokumente der Akte">
        <form role="search" onSubmit={(e) => { e.preventDefault(); const neu = String(new FormData(e.currentTarget).get('q')).trim(); setParams(neu ? { q: neu } : {}, { replace: true }) }}>
          <input key={q} type="search" name="q" defaultValue={q} aria-label="In dieser Akte suchen" placeholder="In dieser Akte suchen" onInput={(e) => { if (!e.currentTarget.value && q) setParams({}, { replace: true }) }} />
        </form>
        <div className="doks">
          {q ? (treffer.fehler ? <FehlerMeldung text={treffer.fehler} erneut={treffer.neuLaden} /> : treffer.laedt ? <Lade was="Fundstellen" /> : (
            <>
              {treffer.daten?.map((t) => { const d = alle.find((x) => x.dokument_id === t.dokument_id); return d && zeile(d, t.auszug ?? 'Der Dateiname passt.') })}
              {!treffer.daten?.length && <p className="leise">Dazu steht nichts in dieser Akte.</p>}
            </>
          )) : alle.map((d) => zeile(d))}
          {!alle.length && <p className="leise">In dieser Akte liegt noch kein Dokument. Oben über „Dokument“ legst du eins hinein.</p>}
        </div>
      </section>
      <section id="seite" className={`seite ${dok?.von ?? ''}`} aria-label="Geöffnetes Dokument">
        {dok && (
          <>
            <header className="zeile">
              <h2>{dok.dateiname}</h2>
              <button type="button" className="knopf schlicht" onClick={() => setWeg(dok)}>In den Papierkorb</button>
              <small>{[dok.betreff !== dok.dateiname && dok.betreff, dok.art, dok.fach !== 'Dokumente' && dok.fach, datum(dok.zeitpunkt)].filter(Boolean).join(', ')}</small>
            </header>
            <Vorschau key={dok.zuordnung_id} datei={dok} />
          </>
        )}
      </section>
      {weg && (
        <LoeschDialog
          titel="Datei in den Papierkorb"
          was={<><strong>{weg.dateiname}</strong> wird aus dieser Akte entfernt.</>}
          hinweis="Die Datei lässt sich aus dem Papierkorb zurückholen."
          knopfText="In den Papierkorb"
          schliessen={() => setWeg(null)}
          ausfuehren={async () => {
            const f = await inPapierkorb('zuordnung', weg.zuordnung_id, weg.dateiname, weg.storage_schluessel)
            if (!f) { setWeg(null); setParams({}, { replace: true }); setEigene((n) => n + 1); melden({ text: 'In den Papierkorb gelegt' }) }
            return { error: f ? { message: f } : null }
          }}
        />
      )}
    </div>
  )
}

function Fristen({ lage, neu, rechnen }: { lage: ReturnType<typeof useEintraege>; neu: () => void; rechnen: () => void }) {
  const melden = useMelden()
  const [offen, setOffen] = useState<Eintrag | null>(null)
  const [weg, setWeg] = useState<Eintrag | null>(null)
  const [alle, setAlle] = useState(false)
  if (lage.fehler) return <FehlerMeldung text={lage.fehler} erneut={lage.neuLaden} />
  if (!lage.daten) return <Lade was="Fristen und Termine" />
  const vorbei = (e: Eintrag) => e.erledigt || e.gestrichen || (e.art === 'termin' && !!e.wann && new Date(e.wann).toLocaleDateString('sv-SE') < heute())
  const erledigte = lage.daten.filter(vorbei).length
  return (
    <section className="karte">
      <div className="zeile">
        <button type="button" className="haupt" onClick={rechnen}>Fristen berechnen</button>
        {erledigte > 0 && <button type="button" className="neben" onClick={() => setAlle(!alle)}>{alle ? 'Nur offene zeigen' : `${erledigte} vergangene und erledigte zeigen`}</button>}
      </div>
      <EintragsListe
        eintraege={lage.daten.filter((e) => alle || !vorbei(e))}
        mitAkte={false}
        leerTitel="Nichts offen"
        oeffnen={setOffen}
        erledigen={async (e) => { const f = await eintragErledigen(e); neu(); melden({ text: f ?? 'Erledigt' }) }}
        werkzeug={(e) => (e.gestrichen
          ? <button type="button" className="knopf schlicht" onClick={async () => { const f = await fristStreichen(e, true); neu(); melden({ text: f ?? 'Frist zurückgeholt' }) }}>zurückholen</button>
          : <button type="button" className="knopf schlicht" onClick={() => setWeg(e)}>{e.tabelle === 'frist' ? 'streichen' : 'löschen'}</button>)}
      />
      {offen && <EintragOeffnen eintrag={offen} schliessen={() => setOffen(null)} fertig={() => { setOffen(null); neu(); melden({ text: 'Gespeichert' }) }} />}
      {weg && (
        <LoeschDialog
          titel={weg.tabelle === 'frist' ? 'Frist streichen' : 'Eintrag löschen'}
          was={<strong>{weg.titel}</strong>}
          hinweis={weg.tabelle === 'frist' ? 'Die Frist bleibt durchgestrichen im Verlauf sichtbar und lässt sich zurückholen.' : undefined}
          knopfText={weg.tabelle === 'frist' ? 'Streichen' : 'Löschen'}
          schliessen={() => setWeg(null)}
          ausfuehren={async () => {
            const f = weg.tabelle === 'frist' ? await fristStreichen(weg) : (await supabase.from(weg.tabelle).delete().eq('id', weg.id)).error?.message
            if (!f) { setWeg(null); neu() }
            return { error: f ? { message: f } : null }
          }}
        />
      )}
    </section>
  )
}

function Fristenrechner({ akte, schliessen, fertig }: { akte: string; schliessen: () => void; fertig: () => void }) {
  const [anlass, setAnlass] = useState(ANLAESSE[0].id)
  const [ab, setAb] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const art = ANLAESSE.find((x) => x.id === anlass)!
  const fristen = ab ? art.fristen(ab) : []
  const speichern = async () => {
    setLaeuft(true)
    const { error } = await supabase.rpc('fristen_anlegen', { p_akte: akte, p_fristen: fristen })
    setLaeuft(false)
    if (error) setFehler(error.message)
    else fertig()
  }
  return (
    <Dialog
      titel="Fristen berechnen"
      schliessen={schliessen}
      fuss={<><button type="button" className="knopf" onClick={schliessen}>Abbrechen</button><button type="button" className="knopf haupt" disabled={!ab || laeuft} onClick={() => void speichern()}>Geprüft, eintragen</button></>}
    >
      <div className="dialog-koerper">
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        <div className="feldgruppe">
          <label className="feld"><span>Was ist gekommen?</span><select value={anlass} onChange={(e) => setAnlass(e.target.value)}>{ANLAESSE.map((x) => <option key={x.id} value={x.id}>{x.titel}</option>)}</select></label>
          <label className="feld"><span>{art.ab}</span><input type="date" value={ab} max={heute()} onChange={(e) => setAb(e.target.value)} /></label>
        </div>
        {fristen.length > 0 && <dl className="breit">{fristen.flatMap((f) => [[f.vorfrist_am, `Vorfrist: ${f.bezeichnung}`], [f.faellig_am, f.bezeichnung]]).map(([d, was]) => <div key={was}><dt>{tag(d)}</dt><dd>{was}<small>{noch(d)}</small></dd></div>)}</dl>}
        <p className="leise">Wochenenden und Feiertage in Baden-Württemberg sind berücksichtigt. Sonderfälle wie fehlende Belehrung oder fünf Monate ab Verkündung nicht. Bitte prüf die Daten, bevor du sie einträgst.</p>
      </div>
    </Dialog>
  )
}

function Beteiligte({ lage, neu, hinzu }: { lage: { daten: Beteiligung[] | null; fehler: string | null; neuLaden: () => void }; neu: () => void; hinzu: () => void }) {
  const melden = useMelden()
  const [weg, setWeg] = useState<Beteiligung | null>(null)
  if (lage.fehler) return <FehlerMeldung text={lage.fehler} erneut={lage.neuLaden} />
  const zeichen = async (b: Beteiligung, wert: string) => {
    if (wert.trim() === (b.eigenes_az ?? '')) return
    const { error } = await supabase.from('akte_beteiligung').update({ eigenes_az: wert.trim() || null }).eq('id', b.id)
    neu()
    melden({ text: error?.message ?? 'Zeichen gespeichert' })
  }
  return (
    <>
      <div className="treffer">
        {lage.daten?.map((b) => b.kontakt && (
          <section key={b.id} className="karte">
            <p className={`zeile ${istGericht(b) ? 'gericht' : b.rolle?.gegenseite ? 'gegner' : b.rolle?.bezeichnung === 'Mandant' ? 'mandant' : ''}`}><span><i />{b.rolle?.bezeichnung ?? 'Beteiligt'}</span><button type="button" className="knopf schlicht" onClick={() => setWeg(b)}>Entfernen</button></p>
            <p><Link to={`/kontakte/${b.kontakt.id}`}><b>{kontaktname(b.kontakt)}</b></Link><small>{anschrift(b.kontakt)}</small><small>{b.kontakt.kontaktweg.map((w) => w.wert).join(', ')}</small></p>
            <label>Aktenzeichen dort<input key={b.eigenes_az ?? ''} defaultValue={b.eigenes_az ?? ''} onBlur={(e) => void zeichen(b, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
          </section>
        ))}
      </div>
      <div className="reihe"><button type="button" className="haupt" onClick={hinzu}>Beteiligten hinzufügen</button></div>
      {weg && (
        <LoeschDialog
          titel="Aus der Akte nehmen"
          was={<><strong>{kontaktname(weg.kontakt)}</strong> ist dann nicht mehr als {weg.rolle?.bezeichnung} eingetragen.</>}
          hinweis="Der Kontakt selbst bleibt bestehen."
          knopfText="Entfernen"
          schliessen={() => setWeg(null)}
          ausfuehren={async () => {
            const { error } = await supabase.from('akte_beteiligung').delete().eq('id', weg.id)
            if (!error) { setWeg(null); neu() }
            return { error }
          }}
        />
      )}
    </>
  )
}

function Verlauf({ id, runde, neu }: { id: string; runde: number; neu: () => void }) {
  const [weg, setWeg] = useState<Vorgang | null>(null)
  const vorgaenge = useAbfrage<Vorgang[]>(
    () => supabase.from('vorgang').select('id, art, betreff, zeitpunkt, richtung, notiz_text, vorgang_dokument(id, dokument:dokument_id(dateiname))').eq('akte_id', id).is('geloescht_am', null).is('vorgang_dokument.geloescht_am', null).order('zeitpunkt', { ascending: false }).limit(500) as never,
    [id, runde],
  )
  if (vorgaenge.fehler) return <FehlerMeldung text={vorgaenge.fehler} erneut={vorgaenge.neuLaden} />
  if (!vorgaenge.daten) return <Lade was="Verlauf" />
  return (
    <section className="karte chronik">
      {vorgaenge.daten.map((v) => (
        <div key={v.id}>
          <span className="leise">{datum(v.zeitpunkt)}</span>
          <div>
            <b>{v.betreff || v.art}</b><small>{[v.betreff && v.art, v.richtung === 'eingang' ? 'Eingang' : v.richtung === 'ausgang' ? 'Ausgang' : ''].filter(Boolean).join(', ')}</small>
            {v.notiz_text && <p>{v.notiz_text}</p>}
            {v.vorgang_dokument.map((d) => d.dokument && <Link key={d.id} to={`/akten/${id}?dok=${d.id}`}>{d.dokument.dateiname}</Link>)}
          </div>
          {/* Vorgänge mit Dateien bleiben: mit dem Vorgang verschwände auch die Zuordnung der Dateien. */}
          {!v.vorgang_dokument.length && <button type="button" className="knopf schlicht" onClick={() => setWeg(v)}>löschen</button>}
        </div>
      ))}
      {!vorgaenge.daten.length && <p className="leise">Noch nichts passiert.</p>}
      {weg && (
        <LoeschDialog
          titel="Eintrag löschen" was={<strong>{weg.betreff || weg.art}</strong>} knopfText="Löschen" schliessen={() => setWeg(null)}
          ausfuehren={async () => {
            const { error } = await supabase.from('vorgang').delete().eq('id', weg.id)
            if (!error) { setWeg(null); neu() }
            return { error }
          }}
        />
      )}
    </section>
  )
}
