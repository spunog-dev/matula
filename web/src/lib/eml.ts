/**
 * Ein kleiner Leser für .eml-Dateien (RFC 5322 / MIME).
 *
 * In den Akten liegen viele E-Mails. Roh ist so eine Datei unlesbar: der
 * Betreff steckt in =?UTF-8?Q?…?=, der Text in quoted-printable, und der
 * eigentliche Inhalt hinter zwei Ebenen multipart. Hier wird nur so viel
 * ausgepackt, wie zum Lesen nötig ist - Kopfzeilen, der Textteil, die
 * Namen der Anhänge.
 *
 * Bewusst ohne Bibliothek: das Format ist alt und stabil, und eine
 * Abhängigkeit mehr im Bündel wiegt schwerer als diese 150 Zeilen.
 *
 * Was hier NICHT passiert: HTML wird nicht gerendert. Eine fremde E-Mail
 * im Browser auszuführen hiesse, Bilder von fremden Servern nachzuladen -
 * ein Zählpixel verriete dem Absender, dass und wann die Nachricht
 * gelesen wurde. Der HTML-Teil wird deshalb von Marken befreit und als
 * Text gezeigt.
 */

export type Email = {
  von: string
  an: string
  kopie: string
  datum: string
  betreff: string
  text: string
  /** Wurde der Text aus einem HTML-Teil gewonnen? Dann ist er grober. */
  ausHtml: boolean
  anhaenge: string[]
}

type Teil = { kopf: Map<string, string>; rumpf: string }

/* --- Kopfzeilen --------------------------------------------------------- */

/** Entfaltet fortgesetzte Zeilen und trennt Kopf von Rumpf. */
function zerlegen(roh: string): Teil {
  const text = roh.replace(/\r\n/g, '\n')
  const schnitt = text.indexOf('\n\n')
  const kopfText = schnitt < 0 ? text : text.slice(0, schnitt)
  const rumpf = schnitt < 0 ? '' : text.slice(schnitt + 2)

  const kopf = new Map<string, string>()
  // Eine Kopfzeile darf auf der nächsten Zeile weitergehen, wenn diese
  // mit Leerraum beginnt.
  const zeilen = kopfText.split('\n')
  let aktuell = ''
  const ablegen = (z: string) => {
    const i = z.indexOf(':')
    if (i > 0) kopf.set(z.slice(0, i).trim().toLowerCase(), z.slice(i + 1).trim())
  }
  for (const z of zeilen) {
    if (/^[ \t]/.test(z) && aktuell) {
      aktuell += ' ' + z.trim()
    } else {
      if (aktuell) ablegen(aktuell)
      aktuell = z
    }
  }
  if (aktuell) ablegen(aktuell)
  return { kopf, rumpf }
}

/** =?UTF-8?Q?Gr=C3=BC=C3=9Fe?= und =?iso-8859-1?B?…?= auflösen. */
export function kopfText(s: string | undefined): string {
  if (!s) return ''
  return s.replace(
    /=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g,
    (_, zeichensatz: string, art: string, inhalt: string) => {
      try {
        const bytes =
          art.toUpperCase() === 'B'
            ? base64Bytes(inhalt)
            : qpBytes(inhalt.replace(/_/g, ' '))
        return entschluesseln(bytes, zeichensatz)
      } catch {
        return inhalt
      }
    },
  ).replace(/\?=\s+=\?/g, '')
}

/* --- Kodierungen -------------------------------------------------------- */

function qpBytes(s: string): Uint8Array {
  // Weiche Zeilenumbrüche (= am Zeilenende) verschwinden.
  const ohneWeich = s.replace(/=\n/g, '')
  const aus: number[] = []
  for (let i = 0; i < ohneWeich.length; i++) {
    if (ohneWeich[i] === '=' && i + 2 < ohneWeich.length) {
      const hex = ohneWeich.slice(i + 1, i + 3)
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        aus.push(parseInt(hex, 16))
        i += 2
        continue
      }
    }
    aus.push(ohneWeich.charCodeAt(i) & 0xff)
  }
  return new Uint8Array(aus)
}

function base64Bytes(s: string): Uint8Array {
  const roh = atob(s.replace(/[^A-Za-z0-9+/=]/g, ''))
  const aus = new Uint8Array(roh.length)
  for (let i = 0; i < roh.length; i++) aus[i] = roh.charCodeAt(i)
  return aus
}

function entschluesseln(bytes: Uint8Array, zeichensatz: string): string {
  const name = (zeichensatz || 'utf-8').toLowerCase().replace(/^"|"$/g, '')
  try {
    return new TextDecoder(name).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** Den Rumpf eines Teils in Text verwandeln, gemäss seiner Kodierung. */
function rumpfText(t: Teil): string {
  const kodierung = (t.kopf.get('content-transfer-encoding') ?? '')
    .toLowerCase()
    .trim()
  const zeichensatz =
    /charset="?([^";]+)"?/i.exec(t.kopf.get('content-type') ?? '')?.[1] ?? 'utf-8'
  try {
    if (kodierung === 'base64') return entschluesseln(base64Bytes(t.rumpf), zeichensatz)
    if (kodierung === 'quoted-printable')
      return entschluesseln(qpBytes(t.rumpf), zeichensatz)
  } catch {
    /* kaputte Kodierung - dann eben roh */
  }
  return t.rumpf
}

/* --- MIME-Baum ---------------------------------------------------------- */

function grenze(ct: string): string | null {
  return /boundary="?([^";]+)"?/i.exec(ct)?.[1] ?? null
}

/** Läuft den Baum ab und sammelt Textteile und Anhangsnamen. */
function sammeln(
  t: Teil,
  text: { klar: string; html: string },
  anhaenge: string[],
  tiefe = 0,
): void {
  if (tiefe > 8) return // gegen absurd verschachtelte Nachrichten
  const ct = t.kopf.get('content-type') ?? 'text/plain'
  const cd = t.kopf.get('content-disposition') ?? ''

  const dateiname =
    /filename\*?="?([^";]+)"?/i.exec(cd)?.[1] ?? /name="?([^";]+)"?/i.exec(ct)?.[1]
  if (/attachment/i.test(cd) && dateiname) {
    anhaenge.push(kopfText(dateiname))
    return
  }

  if (/^multipart\//i.test(ct)) {
    const g = grenze(ct)
    if (!g) return
    // Der Rumpf besteht aus Abschnitten zwischen --grenze.
    for (const stueck of t.rumpf.split('--' + g).slice(1)) {
      if (stueck.startsWith('--')) break // --grenze-- schliesst ab
      sammeln(zerlegen(stueck.replace(/^\n/, '')), text, anhaenge, tiefe + 1)
    }
    return
  }

  if (/^text\/plain/i.test(ct) && !text.klar) text.klar = rumpfText(t)
  else if (/^text\/html/i.test(ct) && !text.html) text.html = rumpfText(t)
  else if (dateiname) anhaenge.push(kopfText(dateiname))
}

/** HTML zu lesbarem Text - ohne es auszuführen oder nachzuladen. */
function htmlZuText(h: string): string {
  const ohneKopf = h
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  const mitUmbruch = ohneKopf
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
  const roh = mitUmbruch.replace(/<[^>]+>/g, '')
  const entschaerft = document.createElement('textarea')
  entschaerft.innerHTML = roh
  return entschaerft.value.replace(/\n{3,}/g, '\n\n').trim()
}

export function emailLesen(roh: string): Email {
  const t = zerlegen(roh)
  const text = { klar: '', html: '' }
  const anhaenge: string[] = []
  sammeln(t, text, anhaenge)

  const ausHtml = !text.klar && !!text.html
  return {
    von: kopfText(t.kopf.get('from')),
    an: kopfText(t.kopf.get('to')),
    kopie: kopfText(t.kopf.get('cc')),
    datum: kopfText(t.kopf.get('date')),
    betreff: kopfText(t.kopf.get('subject')),
    text: text.klar.trim() || (text.html ? htmlZuText(text.html) : ''),
    ausHtml,
    anhaenge,
  }
}
