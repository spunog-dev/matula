import { useEffect, useState } from 'react'
import { BUCKET, supabase } from '../lib/supabase'
import { Dialog } from './Dialog'
import { Lade, Marke } from './Bausteine'
import { emailLesen, type Email } from '../lib/eml'
import { groesse } from '../lib/format'

/**
 * Eine Datei im Programm ansehen, statt sie herunterzuladen.
 *
 * Was sich zeigen lässt, zeigt sie: PDF im eingebauten Betrachter des
 * Browsers, Bilder als Bild, Text als Text, E-Mails als Brief, Word als
 * PDF, das der Textleser auf dem Server daraus macht. Was sich nicht
 * zeigen lässt - Excel, Outlook-Nachrichten -, sagt das und bietet das
 * Herunterladen an, statt es stillschweigend zu tun.
 *
 * WARUM DIE DATEI ERST GEHOLT UND DANN ALS BLOB ANGEZEIGT WIRD
 *
 * Der Dateispeicher liefert hier alles als application/octet-stream aus.
 * Damit kann ein Browser nichts anfangen: er lädt die Datei herunter statt
 * sie zu zeigen, und Chrome und Edge kennzeichnen einen solchen Download
 * als unsicher - genau das Verhalten, das diese Ansicht abstellen soll.
 *
 * Der Typ steht nicht etwa in der Datenbank. Supabase Storage merkt ihn
 * sich bei der Dateiablage (STORAGE_BACKEND=file) als erweitertes
 * Dateiattribut `user.supabase.content-type` auf der Datei selbst;
 * storage.objects.metadata wird beim Ausliefern nicht gelesen. Die
 * Migration datenbank/1_schema.sql konnte das deshalb nicht beheben - sie setzt
 * den Typ am Datensatz, was für die Oberfläche richtig und nützlich ist,
 * aber an der Auslieferung nichts ändert.
 *
 * Statt alle Dateien auf dem Server mit setfattr anzufassen, wird die
 * Datei hier geholt und mit dem richtigen Typ neu verpackt. Der Browser
 * bekommt dann ein blob:-Objekt vom eigenen Ursprung, zeigt es an - und
 * auch das Herunterladen aus diesem Dialog ist damit sauber typisiert und
 * gilt nicht mehr als unsicher.
 *
 * Der Preis: die Datei liegt beim Ansehen vollständig im Speicher. Bei
 * Akten dieser Grösse ist das vertretbar.
 */

export type Vorschaudatei = {
  /** Unter dieser Nummer liegt bei Word-Dateien das PDF zum Ansehen. */
  dokument_id: string
  dateiname: string
  /** Fehlt oder null: die Datei liegt nicht im Dateispeicher. */
  storage_schluessel?: string | null
  mime_typ?: string | null
  groesse_bytes?: number | null
  /** Wo die Datei im Altsystem lag – wenn sie nicht im Speicher ist. */
  pfad_original?: string | null
}

type Art = 'pdf' | 'bild' | 'text' | 'email' | 'word' | 'office' | 'unbekannt'

/** Was der Textleser in PDF wandelt, siehe WORD in textleser.py. */
const WORD = ['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt']

/** Zum Lesen reichen 60 Sekunden nicht – ein Schriftsatz hat 40 Seiten. */
const GUELTIG = 600

const OFFICE: Record<string, string> = {
  doc: 'Word', dot: 'Word', docx: 'Word', dotx: 'Word',
  xls: 'Excel', xlsx: 'Excel', ppt: 'PowerPoint', pptx: 'PowerPoint',
  odt: 'OpenDocument', ods: 'OpenDocument', rtf: 'Rich Text',
  msg: 'Outlook-Nachricht', zip: 'Archiv',
}

export function endung(name: string): string {
  return /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase() ?? ''
}

/** Dieselbe Zuordnung wie kanzlei.dateityp() in datenbank/1_schema.sql. */
const TYP: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  bmp: 'image/bmp', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
  txt: 'text/plain', csv: 'text/csv', xml: 'text/xml', html: 'text/html',
  htm: 'text/html', json: 'application/json', eml: 'message/rfc822',
  rtf: 'application/rtf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip', msg: 'application/vnd.ms-outlook',
}

/**
 * Der Typ, mit dem die Datei dem Browser gereicht wird. Der Datensatz
 * weiss es meist (datenbank/1_schema.sql hat mime_typ gefüllt); sonst die Endung.
 * Was der Dateispeicher sagt, zählt hier bewusst nicht - er sagt bei
 * jeder Datei application/octet-stream.
 */
function mimeVon(d: Vorschaudatei): string {
  const ausDb = (d.mime_typ ?? '').trim()
  if (ausDb && ausDb !== 'application/octet-stream') return ausDb
  return TYP[endung(d.dateiname)] ?? 'application/octet-stream'
}

export function artVon(d: Pick<Vorschaudatei, 'dateiname' | 'mime_typ'>): Art {
  const e = endung(d.dateiname)
  const m = (d.mime_typ ?? '').toLowerCase()
  if (e === 'pdf' || m.startsWith('application/pdf')) return 'pdf'
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'].includes(e))
    return 'bild'
  if (e === 'eml' || m.startsWith('message/rfc822')) return 'email'
  if (m.startsWith('text/') || ['txt', 'xml', 'html', 'htm', 'csv', 'json'].includes(e))
    return 'text'
  if (WORD.includes(e)) return 'word'
  if (e in OFFICE) return 'office'
  return 'unbekannt'
}

/** Lässt sich die Datei im Programm zeigen? */
export function istAnzeigbar(d: Pick<Vorschaudatei, 'dateiname' | 'mime_typ'>): boolean {
  const a = artVon(d)
  return a === 'pdf' || a === 'bild' || a === 'text' || a === 'email' || a === 'word'
}

export function Vorschau({
  datei,
  schliessen,
  unterzeile,
}: {
  datei: Vorschaudatei
  /** Fehlt es, steht die Datei ohne Dialog direkt in der Seite. */
  schliessen?: () => void
  unterzeile?: React.ReactNode
}) {
  const art = artVon(datei)
  const [url, setUrl] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [mail, setMail] = useState<Email | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [laedt, setLaedt] = useState(true)
  /** Bei Word das PDF, sonst dasselbe wie url. */
  const [ansicht, setAnsicht] = useState<string | null>(null)

  useEffect(() => {
    let verworfen = false
    const blobs: string[] = []
    const blob = (roh: ArrayBuffer, type: string) => {
      blobs.push(URL.createObjectURL(new Blob([roh], { type })))
      return blobs[blobs.length - 1]
    }
    setLaedt(true)
    setFehler(null)
    setUrl(null)
    setText(null)
    setMail(null)
    setAnsicht(null)

    async function holen() {
      if (!datei.storage_schluessel) {
        setFehler('Diese Datei liegt nicht im Dateispeicher.')
        setLaedt(false)
        return
      }
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(datei.storage_schluessel, GUELTIG)
      if (verworfen) return
      if (error || !data?.signedUrl) {
        setFehler(error?.message ?? 'Die Datei lässt sich nicht öffnen.')
        setLaedt(false)
        return
      }
      try {
        const a = await fetch(data.signedUrl)
        if (!a.ok) throw new Error(`Abruf fehlgeschlagen (${a.status})`)
        const roh = await a.arrayBuffer()
        if (verworfen) return

        if (art === 'text' || art === 'email') {
          // Hier gelesen statt vom Browser angezeigt: so lässt sich die
          // Kodierung richtig behandeln und HTML entschärfen. E-Mails und
          // alte Textdateien sind oft nicht UTF-8 - erst UTF-8 streng
          // versuchen, sonst Windows-1252; das deckt den Bestand ab.
          let inhalt: string
          try {
            inhalt = new TextDecoder('utf-8', { fatal: true }).decode(roh)
          } catch {
            inhalt = new TextDecoder('windows-1252').decode(roh)
          }
          if (art === 'email') setMail(emailLesen(inhalt))
          else setText(inhalt)
        }

        // Neu verpackt mit dem richtigen Typ - siehe Kopfkommentar.
        const original = blob(roh, mimeVon(datei))
        setUrl(original)
        if (art !== 'word') setAnsicht(original)
      } catch (e) {
        if (!verworfen) setFehler(e instanceof Error ? e.message : String(e))
      }
      if (!verworfen) setLaedt(false)
      if (art !== 'word') return
      // Bei einer frischen Datei braucht der Server ein paar Sekunden.
      for (let versuch = 0; versuch < 40 && !verworfen; versuch++) {
        const { data: pdf } = await supabase.storage.from(BUCKET).download(`vorschau/${datei.dokument_id}.pdf`)
        if (verworfen) return
        if (pdf) return setAnsicht(blob(await pdf.arrayBuffer(), 'application/pdf'))
        await new Promise((weiter) => setTimeout(weiter, 3000))
      }
      if (!verworfen) setFehler('Diese Word-Datei lässt sich nicht als PDF zeigen. Herunterladen geht.')
    }

    void holen()
    return () => {
      verworfen = true
      blobs.forEach((b) => URL.revokeObjectURL(b))
    }
  }, [datei.storage_schluessel, art])

  const knoepfe = (
        <>
          <span className="links" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {url && (
              <a className="knopf" href={url} download={datei.dateiname}>
                Herunterladen
              </a>
            )}
          </span>
          {ansicht && art !== 'office' && art !== 'unbekannt' && (
            <a className="knopf" href={ansicht} target="_blank" rel="noreferrer">
              In neuem Fenster
            </a>
          )}
        </>
  )
  const inhalt = (
      <div className="vorschau">
        {laedt ? (
          <Lade was="Datei" />
        ) : fehler ? (
          <div className="kein">
            <div>
              <p className="fehler" style={{ margin: 0 }}>
                {fehler}
              </p>
              {datei.pfad_original && (
                <p style={{ fontSize: '0.8rem', color: 'var(--tinte-leise)' }}>
                  Im Altsystem lag sie unter{' '}
                  <span style={{ fontFamily: 'var(--schrift-fest)' }}>
                    {datei.pfad_original}
                  </span>
                </p>
              )}
            </div>
          </div>
        ) : (art === 'pdf' || art === 'word') && ansicht ? (
          <iframe src={`${ansicht}#navpanes=0&view=FitH`} title={datei.dateiname} />
        ) : art === 'bild' && url ? (
          <div className="bild">
            <img src={url} alt={datei.dateiname} />
          </div>
        ) : art === 'email' && mail ? (
          <>
            <dl className="briefkopf">
              <dt>Von</dt>
              <dd>{mail.von || '—'}</dd>
              <dt>An</dt>
              <dd>{mail.an || '—'}</dd>
              {mail.kopie && (
                <>
                  <dt>Kopie</dt>
                  <dd>{mail.kopie}</dd>
                </>
              )}
              <dt>Datum</dt>
              <dd>{mail.datum || '—'}</dd>
              <dt>Betreff</dt>
              <dd>
                <strong>{mail.betreff || '(ohne Betreff)'}</strong>
              </dd>
              {mail.anhaenge.length > 0 && (
                <>
                  <dt>Anhänge</dt>
                  <dd>
                    {mail.anhaenge.map((a) => (
                      <Marke key={a}>{a}</Marke>
                    ))}{' '}
                    <span style={{ color: 'var(--tinte-leise)', fontSize: '0.8rem' }}>
                      – im Herunterladen enthalten
                    </span>
                  </dd>
                </>
              )}
            </dl>
            {mail.ausHtml && (
              <p
                style={{
                  margin: 0,
                  padding: '6px 18px',
                  fontSize: '0.78rem',
                  color: 'var(--tinte-leise)',
                  borderBottom: '1px solid var(--rand)',
                }}
              >
                Diese Nachricht hat nur einen HTML-Teil. Er wird als Text gezeigt und
                nicht ausgeführt – sonst würden Bilder von fremden Servern geladen und
                der Absender erführe, dass Sie die Nachricht gelesen haben.
              </p>
            )}
            <pre className="text">{mail.text || '(kein Text in dieser Nachricht)'}</pre>
          </>
        ) : art === 'text' && text !== null ? (
          <pre className="text">{text}</pre>
        ) : art === 'word' ? (
          <Lade was="Ansicht" />
        ) : (
          <div className="kein">
            <div style={{ maxWidth: 420 }}>
              <p style={{ margin: '0 0 6px', fontSize: '1rem' }}>
                {OFFICE[endung(datei.dateiname)]
                  ? `${OFFICE[endung(datei.dateiname)]}-Datei`
                  : 'Unbekanntes Format'}
              </p>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--tinte-leise)' }}>
                Dieses Format kann der Browser nicht anzeigen. Die Datei lässt sich
                herunterladen und im jeweiligen Programm öffnen.
              </p>
            </div>
          </div>
        )}
      </div>
  )

  if (!schliessen) {
    return (
      <>
        {inhalt}
        <div className="dialog-fuss">{knoepfe}</div>
      </>
    )
  }
  return (
    <Dialog
      titel={datei.dateiname}
      breite="voll"
      unterzeile={
        unterzeile ?? (
          <>
            {OFFICE[endung(datei.dateiname)] ?? endung(datei.dateiname).toUpperCase()}
            {datei.groesse_bytes ? ` · ${groesse(datei.groesse_bytes)}` : ''}
          </>
        )
      }
      schliessen={schliessen}
      fuss={
        <>
          {knoepfe}
          <button type="button" className="knopf haupt" onClick={schliessen}>
            Schliessen
          </button>
        </>
      }
    >
      {inhalt}
    </Dialog>
  )
}
