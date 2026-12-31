import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { tageBis } from './logik'

/** Wie kanzlei.akte_dokument.von; ohne Angabe bleibt das Blatt grau. */
export type Absender = 'gericht' | 'gegner' | 'mandant' | 'selbst'
export const ABSENDER: Record<Absender, string> = { gericht: 'Gericht', gegner: 'Gegenseite', mandant: 'Mandant', selbst: 'Von dir' }

export type AkteKurz = { id: string; aktenzeichen: string; rubrum: string | null }

export const heute = () => new Date().toLocaleDateString('sv-SE')

const WOCHENTAG = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })
const MIT_JAHR = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
/** „Do 11.02.“, in anderen Jahren mit Jahreszahl. */
export const tag = (iso: string) => {
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso)
  return (d.getFullYear() === new Date().getFullYear() ? WOCHENTAG : MIT_JAHR).format(d).replace(/\.?,/, '')
}
export const uhrzeit = (zeitpunkt: string) => new Date(zeitpunkt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
export const noch = (iso: string) => {
  const n = tageBis(heute(), iso.length === 10 ? iso : new Date(iso).toLocaleDateString('sv-SE'))
  return n < 0 ? 'überfällig' : n === 0 ? 'heute' : n === 1 ? 'morgen' : `noch ${n} Tage`
}

/** Die Datenbank rahmt Fundstellen mit U+E000 und U+E001. */
export function Fundstelle({ text }: { text: string }) {
  return <>{text.split(/[\uE000\uE001]/).map((t, i) => (i % 2 ? <mark key={i}>{t}</mark> : t))}</>
}

export function Kopf({ titel, children }: { titel: ReactNode; children?: ReactNode }) {
  return (
    <header className="kopf">
      <h1>{titel}</h1>
      {children}
    </header>
  )
}

export function Wahl<T extends string>({ name, werte, wert, setze }: { name: string; werte: readonly (readonly [T, ReactNode])[]; wert: T; setze: (w: T) => void }) {
  return (
    <div className="wahl" role="group" aria-label={name}>
      {werte.map(([w, t]) => (
        <button key={w} type="button" aria-pressed={w === wert} onClick={() => setze(w)}>
          {t}
        </button>
      ))}
    </div>
  )
}

export function Nichts({ titel, text, zu, link }: { titel: string; text: string; zu: string; link: string }) {
  return (
    <section className="karte nichts">
      <h1>{titel}</h1>
      <p>{text}</p>
      <Link className="haupt" to={zu}>{link}</Link>
    </section>
  )
}
