/**
 * Ein schlichter Brief als Word-Datei, ohne zusätzliches Paket: eine .docx
 * ist ein ZIP mit drei XML-Teilen, und ein ZIP darf unkomprimiert sein.
 */
const TABELLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
const crc32 = (d: Uint8Array) => ~d.reduce((c, b) => TABELLE[(c ^ b) & 255] ^ (c >>> 8), ~0) >>> 0

function zip(teile: [string, string][]): Uint8Array {
  const zeichen = new TextEncoder()
  const vorn: Uint8Array[] = []
  const verzeichnis: Uint8Array[] = []
  let ort = 0
  for (const [name, text] of teile) {
    const n = zeichen.encode(name)
    const d = zeichen.encode(text)
    // Version 2.0, Namen in UTF-8, unkomprimiert, Datum 01.01.1980
    const gemeinsam = [20, 0, 0, 8, 0, 0, 0, 0, 33, 0, ...u32(crc32(d)), ...u32(d.length), ...u32(d.length), ...u16(n.length), 0, 0]
    vorn.push(Uint8Array.from([0x50, 0x4b, 3, 4, ...gemeinsam]), n, d)
    verzeichnis.push(Uint8Array.from([0x50, 0x4b, 1, 2, 20, 0, ...gemeinsam, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(ort)]), n)
    ort += 30 + n.length + d.length
  }
  const laenge = verzeichnis.reduce((s, x) => s + x.length, 0)
  const ende = Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(teile.length), ...u16(teile.length), ...u32(laenge), ...u32(ort), 0, 0])
  const alles = [...vorn, ...verzeichnis, ende]
  const aus = new Uint8Array(alles.reduce((s, x) => s + x.length, 0))
  let i = 0
  for (const x of alles) { aus.set(x, i); i += x.length }
  return aus
}
const u16 = (n: number) => [n & 255, (n >>> 8) & 255]
const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)]
// Steuerzeichen sind in XML nicht erlaubt und machen die Datei unlesbar.
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

export type Absatz = { text: string; fett?: boolean; rechts?: boolean }

export function wordDatei(absaetze: Absatz[]): Uint8Array {
  const KOPF = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const p = absaetze.map((a) => {
    const zeilen = xml(a.text).split('\n').map((z) => `<w:t xml:space="preserve">${z}</w:t>`).join('<w:br/>')
    return `<w:p><w:pPr><w:spacing w:after="200" w:line="276" w:lineRule="auto"/>${a.rechts ? '<w:jc w:val="right"/>' : ''}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${a.fett ? '<w:b/>' : ''}<w:sz w:val="22"/></w:rPr>${zeilen}</w:r></w:p>`
  }).join('')
  return zip([
    ['[Content_Types].xml', `${KOPF}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${KOPF}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${KOPF}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ])
}
