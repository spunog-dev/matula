const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (tag: string) => new Date(tag + 'T00:00:00Z')

export function plusTage(tag: string, n: number): string {
  const d = utc(tag)
  d.setUTCDate(d.getUTCDate() + n)
  return iso(d)
}

export const tageBis = (von: string, bis: string) => Math.round((+utc(bis) - +utc(von)) / 86_400_000)

/** Ostersonntag nach Gauß, in der Fassung von Lichtenberg. */
function ostern(jahr: number): string {
  const k = Math.floor(jahr / 100)
  const m = 15 + Math.floor((3 * k + 3) / 4) - Math.floor((8 * k + 13) / 25)
  const a = jahr % 19
  const d = (19 * a + m) % 30
  const r = Math.floor((d + Math.floor(a / 11)) / 29)
  const og = 21 + d - r
  const sz = 7 - ((jahr + Math.floor(jahr / 4) + 2 - Math.floor((3 * k + 3) / 4)) % 7)
  return plusTage(`${jahr}-03-01`, og + 7 - ((og - sz) % 7) - 1)
}

/** Gesetzliche Feiertage in Baden-Württemberg. */
// shortcut: nur Baden-Württemberg. Für Gerichte in anderen Ländern gelten andere Feiertage; ergänzen, wenn das vorkommt.
export function istFeiertag(tag: string): boolean {
  if (['01-01', '01-06', '05-01', '10-03', '11-01', '12-25', '12-26'].includes(tag.slice(5))) return true
  const o = ostern(+tag.slice(0, 4))
  // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag, Fronleichnam
  return [-2, 1, 39, 50, 60].some((n) => plusTage(o, n) === tag)
}

/** Fällt das Ende auf Samstag, Sonntag oder Feiertag, gilt der nächste Werktag (§ 222 Abs. 2 ZPO, § 193 BGB, § 43 Abs. 2 StPO). */
export function werktag(tag: string): string {
  const w = utc(tag).getUTCDay()
  return w === 0 || w === 6 || istFeiertag(tag) ? werktag(plusTage(tag, 1)) : tag
}

/** Monatsfrist nach § 188 Abs. 2 und 3 BGB: gleicher Tag, sonst der letzte des Monats. */
export function monatsfrist(ab: string, monate: number): string {
  const d = utc(ab)
  const letzter = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + monate + 1, 0))
  letzter.setUTCDate(Math.min(d.getUTCDate(), letzter.getUTCDate()))
  return werktag(iso(letzter))
}

const wochenfrist = (ab: string, wochen: number) => werktag(plusTage(ab, wochen * 7))

export type NeueFrist = { typ: 'notfrist' | 'frist'; bezeichnung: string; faellig_am: string; vorfrist_am: string }
const neu = (typ: NeueFrist['typ'], bezeichnung: string, faellig_am: string): NeueFrist => ({ typ, bezeichnung, faellig_am, vorfrist_am: plusTage(faellig_am, -7) })

/** Was ein Ereignis an Fristen auslöst. Die Vorfrist liegt eine Woche davor. */
export const ANLAESSE: { id: string; titel: string; ab: string; fristen: (ab: string) => NeueFrist[] }[] = [
  { id: 'urteil', titel: 'Urteil, Berufung im Zivilprozess', ab: 'Zugestellt am', fristen: (ab) => [neu('notfrist', 'Berufung einlegen, § 517 ZPO', monatsfrist(ab, 1)), neu('frist', 'Berufung begründen, § 520 Abs. 2 ZPO', monatsfrist(ab, 2))] },
  { id: 'arbeitsurteil', titel: 'Urteil, Berufung im Arbeitsrecht', ab: 'Zugestellt am', fristen: (ab) => [neu('notfrist', 'Berufung einlegen, § 66 ArbGG', monatsfrist(ab, 1)), neu('frist', 'Berufung begründen, § 66 ArbGG', monatsfrist(ab, 2))] },
  { id: 'versaeumnis', titel: 'Versäumnisurteil oder Vollstreckungsbescheid', ab: 'Zugestellt am', fristen: (ab) => [neu('notfrist', 'Einspruch, § 339 ZPO', wochenfrist(ab, 2))] },
  { id: 'kuendigung', titel: 'Kündigung des Arbeitsverhältnisses', ab: 'Zugegangen am', fristen: (ab) => [neu('frist', 'Kündigungsschutzklage, § 4 KSchG', wochenfrist(ab, 3))] },
  { id: 'bussgeld', titel: 'Bußgeldbescheid', ab: 'Zugestellt am', fristen: (ab) => [neu('frist', 'Einspruch, § 67 OWiG', wochenfrist(ab, 2))] },
  { id: 'strafbefehl', titel: 'Strafbefehl', ab: 'Zugestellt am', fristen: (ab) => [neu('frist', 'Einspruch, § 410 StPO', wochenfrist(ab, 2))] },
  { id: 'verwaltungsakt', titel: 'Bescheid, Widerspruch', ab: 'Bekannt gegeben am', fristen: (ab) => [neu('frist', 'Widerspruch, § 70 VwGO', monatsfrist(ab, 1))] },
  { id: 'widerspruchsbescheid', titel: 'Widerspruchsbescheid, Klage', ab: 'Zugestellt am', fristen: (ab) => [neu('frist', 'Klage, § 74 VwGO', monatsfrist(ab, 1))] },
]

/** Versteht „Frist Brandner 11.02.“, ohne Jahr gilt der nächste solche Tag. */
export function fristEingabe(q: string, heute: string): { name: string; datum: string } | null {
  const m = q.trim().match(/^frist\s+(.+?)\s+(\d{1,2})\.(\d{1,2})\.(\d{4})?$/i)
  if (!m) return null
  const bau = (jahr: number) => `${jahr}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  let datum = bau(m[4] ? +m[4] : +heute.slice(0, 4))
  if (!m[4] && datum < heute) datum = bau(+heute.slice(0, 4) + 1)
  return isNaN(+utc(datum)) || iso(utc(datum)) !== datum ? null : { name: m[1], datum }
}
