import type { ReactNode } from 'react'

/* Kleine Bausteine, damit die Formulare lesbar bleiben und überall
   gleich aussehen. Kein Formular-Framework - die Masken sind flach. */

export function Gruppe({
  children,
  eins = false,
}: {
  children: ReactNode
  eins?: boolean
}) {
  return <div className={eins ? 'feldgruppe eins' : 'feldgruppe'}>{children}</div>
}

export function Abschnitt({ titel, children }: { titel?: string; children: ReactNode }) {
  return (
    <section className="abschnitt">
      {titel && <h3>{titel}</h3>}
      {children}
    </section>
  )
}

type Gemeinsam = {
  id: string
  titel: string
  pflicht?: boolean
  hinweis?: string
}

export function Text({
  id,
  titel,
  pflicht,
  hinweis,
  wert,
  setzen,
  art = 'text',
  platzhalter,
}: Gemeinsam & {
  wert: string
  setzen: (s: string) => void
  art?: 'text' | 'date' | 'datetime-local' | 'number' | 'email' | 'tel' | 'time'
  platzhalter?: string
}) {
  return (
    <label className="feld" htmlFor={id}>
      <span>
        {titel}
        {pflicht && <span className="pflicht"> *</span>}
      </span>
      <input
        id={id}
        type={art}
        value={wert}
        required={pflicht}
        placeholder={platzhalter}
        step={art === 'number' ? '0.01' : undefined}
        onChange={(e) => setzen(e.target.value)}
      />
      {hinweis && <span className="hinweis">{hinweis}</span>}
    </label>
  )
}

export function Mehrzeilig({
  id,
  titel,
  hinweis,
  wert,
  setzen,
  zeilen = 3,
}: Gemeinsam & { wert: string; setzen: (s: string) => void; zeilen?: number }) {
  return (
    <label className="feld" htmlFor={id}>
      <span>{titel}</span>
      <textarea id={id} rows={zeilen} value={wert} onChange={(e) => setzen(e.target.value)} />
      {hinweis && <span className="hinweis">{hinweis}</span>}
    </label>
  )
}

export function Auswahl({
  id,
  titel,
  pflicht,
  hinweis,
  wert,
  setzen,
  werte,
  leerText = '— keine Angabe —',
}: Gemeinsam & {
  wert: string
  setzen: (s: string) => void
  werte: { wert: string; text: string }[]
  leerText?: string | null
}) {
  return (
    <label className="feld" htmlFor={id}>
      <span>
        {titel}
        {pflicht && <span className="pflicht"> *</span>}
      </span>
      <select id={id} value={wert} required={pflicht} onChange={(e) => setzen(e.target.value)}>
        {leerText !== null && <option value="">{leerText}</option>}
        {werte.map((w) => (
          <option key={w.wert} value={w.wert}>
            {w.text}
          </option>
        ))}
      </select>
      {hinweis && <span className="hinweis">{hinweis}</span>}
    </label>
  )
}

export function Haken({
  id,
  titel,
  wert,
  setzen,
}: {
  id: string
  titel: string
  wert: boolean
  setzen: (b: boolean) => void
}) {
  return (
    <label className="feld kasten" htmlFor={id}>
      <input id={id} type="checkbox" checked={wert} onChange={(e) => setzen(e.target.checked)} />
      <span>{titel}</span>
    </label>
  )
}

/** Leerer Text wird zu NULL – Altsystem hat '' für „nicht gesetzt" benutzt,
    im Zielmodell steht dafür NULL. */
export const nz = (s: string): string | null => {
  const t = s.trim()
  return t === '' ? null : t
}

export const nzZahl = (s: string): number | null => {
  const t = s.trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
