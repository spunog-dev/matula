// Selbsttest: node src/neu/logik.pruefen.mjs
import assert from 'node:assert/strict'
import * as l from './logik.ts'
import { relativ, tageBis } from '../lib/format.ts'

assert.equal(l.werktag('2027-02-13'), '2027-02-15') // Samstag
assert.equal(l.werktag('2027-01-06'), '2027-01-07') // Heilige Drei Könige
assert.equal(l.werktag('2026-12-25'), '2026-12-28') // zwei Feiertage und ein Sonntag
// Ostern 2024 bis 2027, 2038 ist der späteste Fall
for (const [o, n] of [['2024-04-01', 1], ['2025-04-21', 1], ['2026-04-06', 1], ['2027-03-29', 1], ['2038-04-26', 1], ['2027-03-26', 1], ['2027-05-06', 1], ['2027-05-17', 1], ['2027-05-27', 1], ['2026-06-04', 1], ['2027-05-28', 0]])
  assert.equal(l.istFeiertag(o), !!n, o)

assert.equal(l.monatsfrist('2027-01-31', 1), '2027-03-01') // 28.02. ist ein Sonntag
assert.equal(l.monatsfrist('2026-12-31', 2), '2027-03-01')

const fristen = (id, ab) => l.ANLAESSE.find((a) => a.id === id).fristen(ab).map((f) => [f.faellig_am, f.vorfrist_am])
assert.deepEqual(fristen('urteil', '2027-01-11'), [['2027-02-11', '2027-02-04'], ['2027-03-11', '2027-03-04']])
assert.deepEqual(fristen('kuendigung', '2026-12-30'), [['2027-01-20', '2027-01-13']])
assert.deepEqual(fristen('kuendigung', '2026-12-16'), [['2027-01-07', '2026-12-31']]) // endet am Feiertag
assert.deepEqual(fristen('bussgeld', '2027-03-12'), [['2027-03-30', '2027-03-23']]) // Karfreitag bis Ostermontag

assert.deepEqual(l.fristEingabe('Frist Brandner 11.02.', '2027-01-12'), { name: 'Brandner', datum: '2027-02-11' })
assert.equal(l.fristEingabe('frist Brandner 05.01.', '2027-01-12').datum, '2028-01-05')
assert.equal(l.fristEingabe('Frist 9/26 31.02.', '2027-01-12'), null)
// Tagesabstand hängt nicht an der Uhrzeit
for (const std of [0, 11, 13, 23]) {
  const m = new Date(); m.setDate(m.getDate() + 1); m.setHours(std, 30)
  assert.equal(tageBis(m.toISOString()), 1); assert.equal(relativ(m.toLocaleDateString('sv-SE')), 'morgen')
}
console.log('alles in Ordnung')
