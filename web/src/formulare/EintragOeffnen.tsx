import type { Eintrag } from '../bausteine/Kalender'
import { TerminForm } from './TerminForm'
import { FristForm } from './FristForm'
import { AufgabeForm } from './AufgabeForm'

/**
 * Einen Eintrag öffnen – egal welcher Art.
 *
 * Die Liste in bausteine/Kalender.tsx mischt Fristen, Wiedervorlagen und
 * Termine; welche Maske dahintergehört, entscheidet sich hier an einer
 * Stelle statt in jeder Ansicht neu.
 */
export function EintragOeffnen({
  eintrag,
  schliessen,
  fertig,
}: {
  eintrag: Eintrag
  schliessen: () => void
  fertig: () => void
}) {
  const akte = eintrag.akte ?? undefined

  if (eintrag.tabelle === 'termin') {
    return (
      <TerminForm
        termin={eintrag.roh as never}
        akte={akte}
        schliessen={schliessen}
        fertig={fertig}
      />
    )
  }
  if (eintrag.tabelle === 'frist') {
    return (
      <FristForm
        frist={eintrag.roh as never}
        akte={akte}
        schliessen={schliessen}
        fertig={fertig}
      />
    )
  }
  return (
    <AufgabeForm
      aufgabe={eintrag.roh as never}
      akte={akte}
      schliessen={schliessen}
      fertig={fertig}
    />
  )
}
