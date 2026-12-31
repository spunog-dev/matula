import type { ReactNode } from 'react'
import { Leer } from './Bausteine'

export type Spalte<T> = {
  kopf: string
  zelle: (zeile: T) => ReactNode
  /** 'zahl' richtet rechtsbuendig aus, 'fest' nutzt die Monospace-Schrift. */
  art?: 'text' | 'zahl' | 'fest'
  breite?: string
  /**
   * Spalten der Datenbank, nach denen diese Tabellenspalte sortiert -
   * mehrere, wo eine Anzeige aus mehreren Feldern entsteht, etwa das
   * Aktenzeichen aus Jahr und Nummer.
   *
   * Sortiert wird in der Datenbank, nicht im Browser: die Listen sind auf
   * 200 Zeilen begrenzt, ein Umsortieren im Browser wuerde also nur diese
   * 200 drehen und nicht den Bestand.
   */
  sortier?: string[]
}

export type Sortierung = { felder: string[]; auf: boolean }

export function Tabelle<T>({
  spalten,
  zeilen,
  schluessel,
  leerTitel = 'Nichts gefunden',
  leerText,
  sortierung,
  sortieren,
}: {
  spalten: Spalte<T>[]
  zeilen: T[]
  schluessel: (zeile: T, i: number) => string
  leerTitel?: string
  leerText?: string
  sortierung?: Sortierung
  sortieren?: (felder: string[]) => void
}) {
  if (zeilen.length === 0) {
    return <Leer titel={leerTitel} text={leerText} />
  }

  const istAktiv = (s: Spalte<T>) =>
    !!s.sortier && !!sortierung && s.sortier.join(',') === sortierung.felder.join(',')

  return (
    <div className="tabellenrahmen">
      <table className="liste">
        <thead>
          <tr>
            {spalten.map((s) => {
              const aktiv = istAktiv(s)
              const klickbar = !!s.sortier && !!sortieren
              return (
                <th
                  key={s.kopf}
                  className={s.art === 'zahl' ? 'zahl' : undefined}
                  style={s.breite ? { width: s.breite } : undefined}
                  aria-sort={aktiv ? (sortierung!.auf ? 'ascending' : 'descending') : undefined}
                >
                  {klickbar ? (
                    <button
                      type="button"
                      className={aktiv ? 'sortknopf aktiv' : 'sortknopf'}
                      onClick={() => sortieren!(s.sortier!)}
                      title={`Nach ${s.kopf} sortieren`}
                    >
                      {s.kopf}
                      <span className="pfeil" aria-hidden="true">
                        {aktiv ? (sortierung!.auf ? '▲' : '▼') : '⇅'}
                      </span>
                    </button>
                  ) : (
                    s.kopf
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z, i) => (
            <tr key={schluessel(z, i)}>
              {spalten.map((s) => (
                <td key={s.kopf} className={s.art === 'text' || !s.art ? undefined : s.art}>
                  {s.zelle(z)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Sortierzustand aus einem URL-Parameter lesen und schreiben, damit eine
 * einmal gewaehlte Reihenfolge einen Seitenwechsel ueberlebt und sich
 * verschicken laesst. Form: "feld1,feld2:auf".
 */
export function sortierungLesen(roh: string | null, vorgabe: Sortierung): Sortierung {
  if (!roh) return vorgabe
  const [felder, richtung] = roh.split(':')
  if (!felder) return vorgabe
  return { felder: felder.split(','), auf: richtung === 'auf' }
}

export function sortierungSchreiben(s: Sortierung): string {
  return `${s.felder.join(',')}:${s.auf ? 'auf' : 'ab'}`
}

/** Klick auf eine Spalte: gleiche Spalte dreht die Richtung, neue faengt
    absteigend an - bei Datum und Zahl ist das fast immer das Gewollte. */
export function umschalten(bisher: Sortierung, felder: string[]): Sortierung {
  const gleich = bisher.felder.join(',') === felder.join(',')
  return { felder, auf: gleich ? !bisher.auf : false }
}
