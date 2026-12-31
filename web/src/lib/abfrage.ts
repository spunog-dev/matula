import { useCallback, useEffect, useRef, useState } from 'react'
import type { PostgrestError } from '@supabase/supabase-js'

export type Lage<T> = {
  daten: T | null
  laedt: boolean
  fehler: string | null
  neuLaden: () => void
}

type Ergebnis<T> = { data: T | null; error: PostgrestError | null; count?: number | null }

/**
 * Ein Hook fuer alles, was aus der Datenbank kommt. Bewusst klein gehalten:
 * eine Abfrage, drei Zustaende, kein Zwischenspeicher. Wer spaeter
 * Zwischenspeicherung braucht, ersetzt diese Datei - der Rest der Anwendung
 * merkt nichts davon.
 *
 * `schluessel` entscheidet, wann neu geladen wird; `lauf` wird absichtlich
 * nicht beobachtet, damit eine inline geschriebene Abfragefunktion keine
 * Endlosschleife ausloest.
 */
export function useAbfrage<T>(
  lauf: () => PromiseLike<Ergebnis<T>>,
  schluessel: unknown[],
): Lage<T> {
  const [daten, setDaten] = useState<T | null>(null)
  const [laedt, setLaedt] = useState(true)
  const [fehler, setFehler] = useState<string | null>(null)
  const [runde, setRunde] = useState(0)

  const laufRef = useRef(lauf)
  laufRef.current = lauf

  useEffect(() => {
    let verworfen = false
    setLaedt(true)
    setFehler(null)

    Promise.resolve(laufRef.current()).then(
      ({ data, error }) => {
        if (verworfen) return
        if (error) setFehler(lesbar(error))
        else setDaten(data)
        setLaedt(false)
      },
      (e: unknown) => {
        if (verworfen) return
        setFehler(e instanceof Error ? e.message : String(e))
        setLaedt(false)
      },
    )

    return () => {
      verworfen = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...schluessel, runde])

  const neuLaden = useCallback(() => setRunde((r) => r + 1), [])
  return { daten, laedt, fehler, neuLaden }
}

function lesbar(e: PostgrestError): string {
  // PostgREST meldet eine fehlende Freigabe technisch; hier steht, was es
  // fuer den Benutzer bedeutet.
  if (e.code === '42501' || e.message.includes('permission denied')) {
    return 'Keine Berechtigung. Ist Ihr Anmeldekonto mit einem aktiven Mitarbeiter verbunden?'
  }
  if (e.code === 'PGRST301' || e.message.includes('JWT')) {
    return 'Die Sitzung ist abgelaufen. Bitte neu anmelden.'
  }
  return e.message
}

/** Verzoegert einen sich schnell aendernden Wert, z. B. eine Sucheingabe. */
export function useVerzoegert<T>(wert: T, ms = 250): T {
  const [spaet, setSpaet] = useState(wert)
  useEffect(() => {
    const t = setTimeout(() => setSpaet(wert), ms)
    return () => clearTimeout(t)
  }, [wert, ms])
  return spaet
}

/** „eine der Spalten enthält den Text“. Die Anführungszeichen halten Kommas und Klammern in Namen aus dem Filter heraus. */
export function enthaelt(spalten: string[], text: string): string {
  const wert = `"%${text.trim().replace(/[\\"]/g, '\\$&')}%"`
  return spalten.map((s) => `${s}.ilike.${wert}`).join(',')
}
