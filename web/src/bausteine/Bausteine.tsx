import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/* --- Zustandsmarke ------------------------------------------------------ */

type MarkenTon = 'neutral' | 'akzent' | 'gefahr' | 'warn' | 'gut'

export function Marke({ ton = 'neutral', children }: { ton?: MarkenTon; children: ReactNode }) {
  return <span className={ton === 'neutral' ? 'mark' : `mark ${ton}`}>{children}</span>
}

/* --- Kachel ------------------------------------------------------------- */

export function Kachel({
  titel,
  wert,
  fuss,
  ton,
  nach,
}: {
  titel: string
  wert: ReactNode
  fuss?: ReactNode
  ton?: 'gefahr' | 'warn'
  nach?: string
}) {
  const inhalt = (
    <>
      <span className="titel">{titel}</span>
      <span className="wert">{wert}</span>
      {fuss !== undefined && <span className="fuss">{fuss}</span>}
    </>
  )
  const klasse = ton ? `kachel ${ton}` : 'kachel'
  return nach ? (
    <Link className={klasse} to={nach}>
      {inhalt}
    </Link>
  ) : (
    <div className={klasse}>{inhalt}</div>
  )
}

/* --- Tafel -------------------------------------------------------------- */

export function Tafel({
  titel,
  werkzeug,
  children,
  gepolstert = false,
}: {
  titel?: ReactNode
  werkzeug?: ReactNode
  children: ReactNode
  gepolstert?: boolean
}) {
  return (
    <section className="tafel">
      {(titel || werkzeug) && (
        <div className="tafel-kopf">
          {typeof titel === 'string' ? <h2>{titel}</h2> : titel}
          {werkzeug}
        </div>
      )}
      {gepolstert ? <div className="tafel-koerper">{children}</div> : children}
    </section>
  )
}

/* --- Suchfeld ------------------------------------------------------------ */

export function Suchfeld({
  wert,
  setzen,
  platzhalter,
  breite = '280px',
  id,
}: {
  wert: string
  setzen: (s: string) => void
  platzhalter: string
  breite?: string
  id: string
}) {
  return (
    <div className="suchfeld" style={{ width: breite, maxWidth: '100%' }}>
      <label htmlFor={id} className="nur-lesbar" style={sr}>
        {platzhalter}
      </label>
      <input
        id={id}
        type="search"
        value={wert}
        placeholder={platzhalter}
        onChange={(e) => setzen(e.target.value)}
      />
    </div>
  )
}

const sr: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
}

/* --- Zustände ------------------------------------------------------------ */

export function Lade({ was = 'Daten' }: { was?: string }) {
  return (
    <p className="laedt" role="status">
      {was} werden geladen …
    </p>
  )
}

export function FehlerMeldung({ text, erneut }: { text: string; erneut?: () => void }) {
  return (
    <div className="tafel-koerper">
      <p className="fehler" role="alert">
        {text}
      </p>
      {erneut && (
        <button className="knopf" type="button" onClick={erneut} style={{ marginTop: 10 }}>
          Erneut versuchen
        </button>
      )}
    </div>
  )
}

export function Leer({ titel, text }: { titel: string; text?: string }) {
  return (
    <div className="leer">
      <strong>{titel}</strong>
      {text}
    </div>
  )
}

/* --- Reiter --------------------------------------------------------------- */

export function Reiter<T extends string>({
  reiter,
  aktiv,
  waehlen,
}: {
  reiter: { schluessel: T; titel: string; zahl?: number }[]
  aktiv: T
  waehlen: (s: T) => void
}) {
  return (
    <div className="reiter" role="tablist">
      {reiter.map((r) => (
        <button
          key={r.schluessel}
          role="tab"
          type="button"
          aria-selected={aktiv === r.schluessel}
          onClick={() => waehlen(r.schluessel)}
        >
          {r.titel}
          {r.zahl !== undefined && <span className="zahl">{r.zahl}</span>}
        </button>
      ))}
    </div>
  )
}
