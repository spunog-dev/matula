import { useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { enthaelt, useAbfrage, useVerzoegert } from '../lib/abfrage'
import { kontaktname } from '../lib/format'

/**
 * Suchen und auswählen – für Akten und Kontakte.
 *
 * Dieselbe Mechanik braucht der Posteingang beim Zuordnen, das Anlegen
 * einer Frist und die Beteiligtenwahl in der Akte. Deshalb steht sie hier
 * einmal und nicht dreimal.
 */

type Treffer = { id: string; zeile1: string; zeile2?: string | null }

function Suchwahl({
  id,
  platzhalter,
  gewaehlt,
  loesen,
  treffer,
  laedt,
  text,
  setzText,
  zusatz,
}: {
  id: string
  platzhalter: string
  gewaehlt: Treffer | null
  loesen: () => void
  treffer: Treffer[]
  laedt: boolean
  text: string
  setzText: (s: string) => void
  zusatz?: ReactNode
}) {
  if (gewaehlt) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 10px',
          border: '1px solid var(--rand-stark)',
          borderRadius: 'var(--radius)',
          background: 'var(--akzent-hell)',
        }}
      >
        <span style={{ minWidth: 0, flex: 1 }}>
          <strong style={{ fontSize: '0.875rem' }}>{gewaehlt.zeile1}</strong>
          {gewaehlt.zeile2 && (
            <div style={{ fontSize: '0.8rem', color: 'var(--tinte-leise)' }}>
              {gewaehlt.zeile2}
            </div>
          )}
        </span>
        <button type="button" className="knopf schlicht" onClick={loesen}>
          ändern
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="suchfeld">
        <input
          id={id}
          type="search"
          value={text}
          placeholder={platzhalter}
          aria-label={platzhalter}
          onChange={(e) => setzText(e.target.value)}
        />
      </div>
      <div style={{ marginTop: 6, display: 'grid', gap: 2 }}>
        {laedt ? (
          <span style={{ fontSize: '0.8rem', color: 'var(--tinte-schwach)' }}>sucht …</span>
        ) : treffer.length === 0 ? (
          <span style={{ fontSize: '0.8rem', color: 'var(--tinte-schwach)' }}>
            nichts gefunden
          </span>
        ) : null}
        {zusatz}
      </div>
    </div>
  )
}

function TrefferListe({
  treffer,
  waehlen,
}: {
  treffer: Treffer[]
  waehlen: (t: Treffer) => void
}) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2 }}>
      {treffer.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => waehlen(t)}
            style={{
              width: '100%',
              textAlign: 'left',
              border: 0,
              background: 'transparent',
              borderRadius: 'var(--radius)',
              padding: '5px 8px',
              font: 'inherit',
              color: 'var(--tinte)',
            }}
            onMouseOver={(e) => (e.currentTarget.style.background = 'var(--flaeche-leise)')}
            onMouseOut={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            <strong style={{ fontSize: '0.86rem' }}>{t.zeile1}</strong>
            {t.zeile2 && (
              <div style={{ fontSize: '0.8rem', color: 'var(--tinte-leise)' }}>{t.zeile2}</div>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

/* --- Akte --------------------------------------------------------------- */

export function AktenWahl({
  id = 'aktenwahl',
  gewaehlt,
  waehlen,
  nurOffene = true,
}: {
  id?: string
  gewaehlt: { id: string; aktenzeichen: string; rubrum: string | null } | null
  waehlen: (a: { id: string; aktenzeichen: string; rubrum: string | null } | null) => void
  nurOffene?: boolean
}) {
  const [text, setzText] = useState('')
  const spaet = useVerzoegert(text, 250)

  const lage = useAbfrage<{ id: string; aktenzeichen: string; rubrum: string | null }[]>(
    () => {
      const t = spaet.trim()
      let q = supabase
        .from('akte')
        .select('id, aktenzeichen, rubrum')
        .is('geloescht_am', null)
        .order('angelegt_am', { ascending: false })
        .limit(8)
      if (nurOffene) q = q.neq('status', 'abgelegt')
      if (t) q = q.or(enthaelt(['aktenzeichen', 'altzeichen', 'rubrum'], t))
      return q as never
    },
    [spaet, nurOffene],
  )

  const treffer: Treffer[] = (lage.daten ?? []).map((a) => ({
    id: a.id,
    zeile1: a.aktenzeichen,
    zeile2: a.rubrum,
  }))

  return (
    <Suchwahl
      id={id}
      platzhalter="Aktenzeichen, altes Zeichen oder Rubrum …"
      gewaehlt={
        gewaehlt ? { id: gewaehlt.id, zeile1: gewaehlt.aktenzeichen, zeile2: gewaehlt.rubrum } : null
      }
      loesen={() => waehlen(null)}
      treffer={treffer}
      laedt={lage.laedt}
      text={text}
      setzText={setzText}
      zusatz={
        <TrefferListe
          treffer={treffer}
          waehlen={(t) => {
            const a = (lage.daten ?? []).find((x) => x.id === t.id)
            if (a) waehlen(a)
          }}
        />
      }
    />
  )
}

/* --- Kontakt ------------------------------------------------------------ */

export type KontaktKurz = {
  id: string
  typ: string
  titel: string | null
  vorname: string | null
  nachname: string | null
  firmenname: string | null
  rechtsform: string | null
  suchname: string | null
}

export function KontaktWahl({
  id = 'kontaktwahl',
  gewaehlt,
  waehlen,
  neuAnlegen,
}: {
  id?: string
  gewaehlt: KontaktKurz | null
  waehlen: (k: KontaktKurz | null) => void
  neuAnlegen?: () => void
}) {
  const [text, setzText] = useState('')
  const spaet = useVerzoegert(text, 250)

  const lage = useAbfrage<KontaktKurz[]>(
    () => {
      const t = spaet.trim()
      let q = supabase
        .from('kontakt')
        .select('id, typ, titel, vorname, nachname, firmenname, rechtsform, suchname')
        .is('geloescht_am', null)
        .order('nachname', { nullsFirst: false })
        .limit(8)
      if (t) {
        q = q.or(enthaelt(['nachname', 'vorname', 'firmenname', 'suchname'], t))
      }
      return q as never
    },
    [spaet],
  )

  const treffer: Treffer[] = (lage.daten ?? []).map((k) => ({
    id: k.id,
    zeile1: kontaktname(k),
    zeile2: k.typ === 'organisation' ? 'Organisation' : 'Person',
  }))

  return (
    <Suchwahl
      id={id}
      platzhalter="Name oder Firma …"
      gewaehlt={
        gewaehlt
          ? {
              id: gewaehlt.id,
              zeile1: kontaktname(gewaehlt),
              zeile2: gewaehlt.typ === 'organisation' ? 'Organisation' : 'Person',
            }
          : null
      }
      loesen={() => waehlen(null)}
      treffer={treffer}
      laedt={lage.laedt}
      text={text}
      setzText={setzText}
      zusatz={
        <>
          <TrefferListe
            treffer={treffer}
            waehlen={(t) => {
              const k = (lage.daten ?? []).find((x) => x.id === t.id)
              if (k) waehlen(k)
            }}
          />
          {neuAnlegen && (
            <button
              type="button"
              className="knopf schlicht"
              style={{ justifySelf: 'start', color: 'var(--akzent)' }}
              onClick={neuAnlegen}
            >
              + Kontakt neu anlegen
            </button>
          )}
        </>
      }
    />
  )
}
