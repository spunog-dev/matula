import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

type Meldung = { text: string; zurueck?: () => void }

const Kontext = createContext<(m: Meldung | null) => void>(() => {})
/** Kurze Bestätigung am unteren Rand, auf Wunsch mit „Rückgängig“. */
export const useMelden = () => useContext(Kontext)

export function Meldungen({ children }: { children: ReactNode }) {
  const [meldung, setMeldung] = useState<Meldung | null>(null)
  useEffect(() => {
    if (!meldung) return
    const uhr = setTimeout(() => setMeldung(null), 10_000)
    return () => clearTimeout(uhr)
  }, [meldung])
  return (
    <Kontext.Provider value={setMeldung}>
      {children}
      <div className="meldung" role="status">
        {meldung && (
          <div>
            {meldung.text}
            {meldung.zurueck && <button type="button" onClick={() => { meldung.zurueck!(); setMeldung(null) }}>Rückgängig</button>}
            <button type="button" aria-label="Schließen" onClick={() => setMeldung(null)}>✕</button>
          </div>
        )}
      </div>
    </Kontext.Provider>
  )
}
