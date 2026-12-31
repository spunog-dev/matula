import { useState, type ReactNode } from 'react'
import { Dialog } from './Dialog'

/**
 * Löschen in zwei Stufen: Der Dialog nennt, was verschwindet und was daran
 * hängt, und erst der rote Knopf führt es aus. Kein Browser-Dialog, damit
 * dort stehen kann, worum es geht.
 *
 * Wo nicht gelöscht, sondern nur ausgeblendet wird - bei Kontakten, die an
 * Akten hängen - steht das als Hinweis statt als Warnung.
 */
export function LoeschDialog({
  titel,
  was,
  abhaengig,
  hinweis,
  knopfText = 'Endgültig löschen',
  ausfuehren,
  schliessen,
}: {
  titel: string
  /** Was genau verschwindet – eine Zeile, gut lesbar. */
  was: ReactNode
  /** Was daran hängt, z. B. ["12 Vorgänge", "2 Fristen"]. */
  abhaengig?: string[]
  /** Wird statt der Warnung gezeigt, wenn nur ausgeblendet wird. */
  hinweis?: ReactNode
  knopfText?: string
  ausfuehren: () => Promise<{ error: { message: string } | null }>
  schliessen: () => void
}) {
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)

  async function los() {
    setLaeuft(true)
    setFehler(null)
    const { error } = await ausfuehren()
    setLaeuft(false)
    if (error) setFehler(error.message)
  }

  return (
    <Dialog
      titel={titel}
      breite="schmal"
      schliessen={schliessen}
      fuss={
        <>
          <button type="button" className="knopf" onClick={schliessen}>
            Abbrechen
          </button>
          <button
            type="button"
            className={hinweis ? 'knopf haupt' : 'knopf gefahr'}
            disabled={laeuft}
            onClick={() => void los()}
          >
            {laeuft ? 'Einen Moment …' : knopfText}
          </button>
        </>
      }
    >
      <div className="dialog-koerper">
        {fehler && (
          <p className="fehler" role="alert" style={{ marginBottom: 12 }}>
            {fehler}
          </p>
        )}

        <p style={{ marginTop: 0, fontSize: '0.95rem' }}>{was}</p>

        {hinweis ? (
          <p style={{ fontSize: '0.875rem', color: 'var(--tinte-leise)' }}>{hinweis}</p>
        ) : (
          <div className="warnkasten">
            <strong>Das lässt sich nicht rückgängig machen.</strong>
            {abhaengig && abhaengig.length > 0 && (
              <>
                {' '}
                Mit entfernt wird:
                <ul>
                  {abhaengig.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
