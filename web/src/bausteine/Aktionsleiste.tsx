import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AkteForm } from '../formulare/AkteForm'
import { KontaktForm } from '../formulare/KontaktForm'
import { TerminForm } from '../formulare/TerminForm'
import { FristForm } from '../formulare/FristForm'
import { AufgabeForm } from '../formulare/AufgabeForm'
import { NotizForm } from '../formulare/NotizForm'
import { DokumentForm } from '../formulare/DokumentForm'

export type AkteKurz = { id: string; aktenzeichen: string; rubrum: string | null }

type Maske =
  | 'akte'
  | 'kontakt'
  | 'dokument'
  | 'notiz'
  | 'frist'
  | 'aufgabe'
  | 'wiedervorlage'
  | 'termin'

const KNOEPFE: { maske: Maske; titel: string }[] = [
  { maske: 'akte', titel: 'Akte' },
  { maske: 'kontakt', titel: 'Kontakt' },
  { maske: 'dokument', titel: 'Dokument' },
  { maske: 'notiz', titel: 'Notiz' },
  { maske: 'frist', titel: 'Frist' },
  { maske: 'aufgabe', titel: 'Aufgabe' },
  { maske: 'wiedervorlage', titel: 'Wiedervorlage' },
  { maske: 'termin', titel: 'Termin' },
]

/**
 * Die Leiste zum Anlegen – über der Übersicht ohne Aktenbezug, in der Akte
 * mit vorbelegter Akte. Ein Baustein, damit „Frist anlegen" überall
 * dieselbe Maske öffnet und dieselben Regeln gelten.
 */
export function Aktionsleiste({
  akte,
  nachAenderung,
  ohne = [],
}: {
  akte?: AkteKurz
  nachAenderung?: () => void
  ohne?: Maske[]
}) {
  const [offen, setOffen] = useState<Maske | null>(null)
  const navigate = useNavigate()

  const zu = () => setOffen(null)
  const fertig = () => {
    setOffen(null)
    nachAenderung?.()
  }

  return (
    <>
      <div className="aktionsleiste">
        {KNOEPFE.filter((k) => !ohne.includes(k.maske)).map((k) => (
          <button key={k.maske} type="button" onClick={() => setOffen(k.maske)}>
            <span className="zeichen" aria-hidden="true">
              +
            </span>
            {k.titel}
          </button>
        ))}
      </div>

      {offen === 'akte' && (
        <AkteForm
          schliessen={zu}
          fertig={(id) => {
            setOffen(null)
            navigate(`/akten/${id}`)
          }}
        />
      )}
      {offen === 'kontakt' && (
        <KontaktForm
          schliessen={zu}
          fertig={(id) => {
            setOffen(null)
            navigate(`/kontakte/${id}`)
          }}
        />
      )}
      {offen === 'dokument' && (
        <DokumentForm akte={akte} schliessen={zu} fertig={fertig} />
      )}
      {offen === 'notiz' && <NotizForm akte={akte} schliessen={zu} fertig={fertig} />}
      {offen === 'frist' && <FristForm akte={akte} schliessen={zu} fertig={fertig} />}
      {offen === 'aufgabe' && (
        <AufgabeForm vorgabeTyp="aufgabe" akte={akte} schliessen={zu} fertig={fertig} />
      )}
      {offen === 'wiedervorlage' && (
        <AufgabeForm vorgabeTyp="wiedervorlage" akte={akte} schliessen={zu} fertig={fertig} />
      )}
      {offen === 'termin' && <TerminForm akte={akte} schliessen={zu} fertig={fertig} />}
    </>
  )
}
