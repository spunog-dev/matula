const DATUM = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

const DATUM_ZEIT = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

const MONAT = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })

const GELD = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
})

export function datum(wert: string | null | undefined): string {
  if (!wert) return '—'
  const d = new Date(wert.length <= 10 ? wert + 'T00:00:00' : wert)
  return isNaN(d.getTime()) ? '—' : DATUM.format(d)
}

export function datumZeit(wert: string | null | undefined): string {
  if (!wert) return '—'
  const d = new Date(wert)
  return isNaN(d.getTime()) ? '—' : DATUM_ZEIT.format(d)
}

export function monat(wert: string | Date): string {
  const d = typeof wert === 'string' ? new Date(wert) : wert
  return MONAT.format(d)
}

export function geld(wert: string | number | null | undefined): string {
  if (wert === null || wert === undefined || wert === '') return '—'
  const n = typeof wert === 'string' ? Number(wert) : wert
  return isNaN(n) ? '—' : GELD.format(n)
}

export function groesse(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes < 1024) return `${bytes} B`
  const einheiten = ['KB', 'MB', 'GB']
  let n = bytes / 1024
  let i = 0
  while (n >= 1024 && i < einheiten.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toLocaleString('de-DE', { maximumFractionDigits: n < 10 ? 1 : 0 })} ${einheiten[i]}`
}

/** "vor 3 Tagen", "in 2 Wochen" – relativ zu heute. */
export function relativ(wert: string | null | undefined): string {
  if (!wert) return ''
  const tage = tageBis(wert)
  if (tage === null) return ''
  const rtf = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })
  if (Math.abs(tage) < 31) return rtf.format(tage, 'day')
  if (Math.abs(tage) < 365) return rtf.format(Math.round(tage / 30), 'month')
  return rtf.format(Math.round(tage / 365), 'year')
}

export function tageBis(wert: string | null | undefined): number | null {
  if (!wert) return null
  const d = new Date(wert.length <= 10 ? wert + 'T00:00:00' : wert)
  if (isNaN(d.getTime())) return null
  // Tag gegen Tag, sonst wäre eine Frist von morgen schon ab Mittag „heute“.
  return Math.round((d.setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
}

/** Anzeigename eines Kontakts, egal ob Person oder Organisation. */
export function kontaktname(k: {
  typ?: string
  vorname?: string | null
  nachname?: string | null
  titel?: string | null
  firmenname?: string | null
  rechtsform?: string | null
  suchname?: string | null
} | null | undefined): string {
  if (!k) return '—'
  if (k.firmenname) {
    return [k.firmenname, k.rechtsform].filter(Boolean).join(' ')
  }
  const teile = [k.titel, k.vorname, k.nachname].filter(Boolean)
  return teile.length ? teile.join(' ') : (k.suchname ?? '—')
}

export function zahl(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : n.toLocaleString('de-DE')
}
