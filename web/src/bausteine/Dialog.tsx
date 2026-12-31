import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Formulare laufen als Dialog über der aktuellen Ansicht, damit der
 * Zusammenhang nicht verlorengeht: Wer in einer Akte eine Frist anlegt,
 * soll die Akte dahinter noch sehen.
 *
 * Escape schliesst, der Fokus bleibt im Dialog, und ein Klick auf den
 * Hintergrund schliesst NICHT - in einem halb ausgefuellten Formular waere
 * das ein teurer Fehlgriff.
 */
export function Dialog({
  titel,
  unterzeile,
  breite = 'normal',
  schliessen,
  fuss,
  children,
}: {
  titel: string
  unterzeile?: ReactNode
  breite?: 'schmal' | 'normal' | 'breit' | 'voll'
  schliessen: () => void
  fuss?: ReactNode
  children: ReactNode
}) {
  const kasten = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const vorher = document.activeElement as HTMLElement | null
    const erstes = kasten.current?.querySelector<HTMLElement>(
      'input, select, textarea, button',
    )
    erstes?.focus()

    function taste(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        schliessen()
        return
      }
      if (e.key !== 'Tab' || !kasten.current) return
      const ziele = [
        ...kasten.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null)
      if (ziele.length === 0) return
      const erster = ziele[0]
      const letzter = ziele[ziele.length - 1]
      if (e.shiftKey && document.activeElement === erster) {
        e.preventDefault()
        letzter.focus()
      } else if (!e.shiftKey && document.activeElement === letzter) {
        e.preventDefault()
        erster.focus()
      }
    }

    document.addEventListener('keydown', taste, true)
    const ueberlauf = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', taste, true)
      document.body.style.overflow = ueberlauf
      vorher?.focus?.()
    }
  }, [schliessen])

  return (
    <div className="dialog-grund" role="presentation">
      <div
        className={breite === 'normal' ? 'dialog' : `dialog ${breite}`}
        role="dialog"
        aria-modal="true"
        aria-label={titel}
        ref={kasten}
      >
        <div className="dialog-kopf">
          <div style={{ minWidth: 0 }}>
            <h2>{titel}</h2>
            {unterzeile && <div className="unterzeile">{unterzeile}</div>}
          </div>
          <button
            type="button"
            className="knopf schlicht"
            onClick={schliessen}
            aria-label="Schliessen"
            style={{ fontSize: '1.1rem', lineHeight: 1 }}
          >
            ×
          </button>
        </div>
        {children}
        {fuss && <div className="dialog-fuss">{fuss}</div>}
      </div>
    </div>
  )
}
