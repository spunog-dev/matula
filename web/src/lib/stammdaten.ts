import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Mitarbeiter, Referat } from './typen'

export type Rolle = { id: string; bezeichnung: string; gegenseite: boolean }

type Stamm = {
  referate: Record<string, Referat>
  mitarbeiter: Record<string, Mitarbeiter>
  rollen: Record<string, Rolle>
}

const LEER: Stamm = { referate: {}, mitarbeiter: {}, rollen: {} }

// Referate, Mitarbeiter und Rollen - das wird einmal je Sitzung
// geladen und danach aus diesem Modul bedient, statt es an jede Liste
// anzuhaengen.
let zwischenspeicher: Stamm | null = null
let unterwegs: Promise<Stamm> | null = null

async function laden(): Promise<Stamm> {
  const [referate, mitarbeiter, rollen] = await Promise.all([
    supabase.from('referat').select('id, kuerzel, bezeichnung'),
    supabase.from('mitarbeiter').select('id, kuerzel, name, rolle, email, aktiv'),
    supabase.from('beteiligungsrolle').select('id, bezeichnung, gegenseite'),
  ])
  const nach = <T extends { id: string }>(zeilen: T[] | null) =>
    Object.fromEntries((zeilen ?? []).map((z) => [z.id, z]))
  return {
    referate: nach((referate.data ?? []) as Referat[]),
    mitarbeiter: nach((mitarbeiter.data ?? []) as Mitarbeiter[]),
    rollen: nach((rollen.data ?? []) as Rolle[]),
  }
}

export function useStammdaten(): Stamm {
  const [stamm, setStamm] = useState<Stamm>(zwischenspeicher ?? LEER)

  useEffect(() => {
    if (zwischenspeicher) return
    let verworfen = false
    unterwegs ??= laden()
    unterwegs.then((s) => {
      zwischenspeicher = s
      if (!verworfen) setStamm(s)
    })
    return () => {
      verworfen = true
    }
  }, [])

  return stamm
}
