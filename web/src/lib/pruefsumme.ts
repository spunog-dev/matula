/**
 * SHA-256 im Browser.
 *
 * Jedes Dokument wird über seine Prüfsumme adressiert - der Ablageschlüssel
 * im Dateispeicher lautet `sha256/<pruefsumme>`. Dadurch landet dieselbe
 * Datei nie zweimal im Speicher, und eine hochgeladene Datei findet von
 * selbst den Platzhalter, der für sie angelegt wurde.
 *
 * `crypto.subtle` gibt es nur in sicherem Kontext - über HTTPS oder auf
 * localhost. Die Kanzlei erreicht das Programm im LAN über http, dort ist
 * es nicht verfügbar. Deshalb hier zusätzlich eine eigene Umsetzung nach
 * FIPS 180-4. Sobald ein Zertifikat davor hängt, übernimmt wieder der
 * Browser, der das deutlich schneller rechnet.
 */

export async function sha256Hex(daten: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    try {
      const roh = await globalThis.crypto.subtle.digest('SHA-256', daten)
      return hex(new Uint8Array(roh))
    } catch {
      /* fällt unten durch */
    }
  }
  return hex(sha256(new Uint8Array(daten)))
}

export function istSchnell(): boolean {
  return !!globalThis.crypto?.subtle
}

function hex(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

// --- FIPS 180-4 -----------------------------------------------------------

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function sha256(nachricht: Uint8Array): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])

  // Auffüllen: 0x80, Nullen, dann die Länge in Bits als 64-Bit-Zahl.
  const laenge = nachricht.length
  const bloecke = Math.ceil((laenge + 9) / 64)
  const gefuellt = new Uint8Array(bloecke * 64)
  gefuellt.set(nachricht)
  gefuellt[laenge] = 0x80
  const bits = laenge * 8
  const sicht = new DataView(gefuellt.buffer)
  // Dateien über 512 MB kommen hier nicht vor; die oberen Bits bleiben 0.
  sicht.setUint32(gefuellt.length - 8, Math.floor(bits / 0x100000000))
  sicht.setUint32(gefuellt.length - 4, bits >>> 0)

  const w = new Uint32Array(64)
  for (let b = 0; b < bloecke; b++) {
    const ab = b * 64
    for (let i = 0; i < 16; i++) w[i] = sicht.getUint32(ab + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = dreh(w[i - 15], 7) ^ dreh(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = dreh(w[i - 2], 17) ^ dreh(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let [a, bb, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const S1 = dreh(e, 6) ^ dreh(e, 11) ^ dreh(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = dreh(a, 2) ^ dreh(a, 13) ^ dreh(a, 22)
      const maj = (a & bb) ^ (a & c) ^ (bb & c)
      const t2 = (S0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = bb
      bb = a
      a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + bb) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }

  const aus = new Uint8Array(32)
  const ausSicht = new DataView(aus.buffer)
  for (let i = 0; i < 8; i++) ausSicht.setUint32(i * 4, h[i])
  return aus
}

const dreh = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0
