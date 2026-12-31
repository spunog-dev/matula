import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { Mitarbeiter } from '../lib/typen'

type SitzungsLage = {
  sitzung: Session | null
  mitarbeiter: Mitarbeiter | null
  /** true, solange Sitzung oder Mitarbeiterdatensatz noch geladen werden. */
  laedt: boolean
  abmelden: () => Promise<void>
}

const Zusammenhang = createContext<SitzungsLage | null>(null)

export function SitzungsRahmen({ children }: { children: ReactNode }) {
  const [sitzung, setSitzung] = useState<Session | null>(null)
  const [mitarbeiter, setMitarbeiter] = useState<Mitarbeiter | null>(null)
  const [laedt, setLaedt] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSitzung(data.session)
      if (!data.session) setLaedt(false)
    })
    const { data: beobachter } = supabase.auth.onAuthStateChange((_e, s) => {
      setSitzung(s)
      if (!s) {
        setMitarbeiter(null)
        setLaedt(false)
      }
    })
    return () => beobachter.subscription.unsubscribe()
  }, [])

  // Wer angemeldet ist, ist noch lange nicht Mitarbeiter. Erst dieser
  // Datensatz laesst Row Level Security Zeilen durch - deshalb wird er
  // hier einmal geholt und entscheidet, was die Oberflaeche zeigt.
  // Beobachtet wird der Benutzer, nicht die Sitzung: die erneuert sich
  // stuendlich, und ein Neuladen wuerde offene Eingaben verwerfen.
  const benutzer = sitzung?.user.id
  useEffect(() => {
    if (!benutzer) return
    let verworfen = false
    setLaedt(true)
    supabase
      .from('mitarbeiter')
      .select('id, kuerzel, name, rolle, email, aktiv')
      .eq('auth_user_id', benutzer)
      .maybeSingle()
      .then(({ data }) => {
        if (verworfen) return
        setMitarbeiter((data as Mitarbeiter) ?? null)
        setLaedt(false)
      })
    return () => {
      verworfen = true
    }
  }, [benutzer])

  const wert = useMemo<SitzungsLage>(
    () => ({
      sitzung,
      mitarbeiter,
      laedt,
      abmelden: async () => {
        await supabase.auth.signOut()
      },
    }),
    [sitzung, mitarbeiter, laedt],
  )

  return <Zusammenhang.Provider value={wert}>{children}</Zusammenhang.Provider>
}

export function useSitzung(): SitzungsLage {
  const s = useContext(Zusammenhang)
  if (!s) throw new Error('useSitzung ausserhalb von SitzungsRahmen verwendet')
  return s
}
