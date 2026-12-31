import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'

export function Anmeldung() {
  const [email, setEmail] = useState('')
  const [passwort, setPasswort] = useState('')
  const [fehler, setFehler] = useState<string | null>(null)
  const [laeuft, setLaeuft] = useState(false)

  async function absenden(e: FormEvent) {
    e.preventDefault()
    setLaeuft(true)
    setFehler(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password: passwort })
    if (error) {
      setFehler(
        error.message === 'Invalid login credentials'
          ? 'E-Mail-Adresse oder Passwort stimmen nicht.'
          : error.message,
      )
      setLaeuft(false)
    }
    // Bei Erfolg uebernimmt SitzungsRahmen; diese Komponente verschwindet.
  }

  return (
    <div className="anmeldung">
      <form onSubmit={absenden}>
        <h1>Kanzlei</h1>
        <p className="hinweis">
          Zugang nur für Mitarbeiter der Kanzlei. Die Daten unterliegen der
          anwaltlichen Verschwiegenheitspflicht.
        </p>

        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}

        <label htmlFor="email">
          E-Mail-Adresse
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        <label htmlFor="passwort">
          Passwort
          <input
            id="passwort"
            name="passwort"
            type="password"
            autoComplete="current-password"
            required
            value={passwort}
            onChange={(e) => setPasswort(e.target.value)}
          />
        </label>

        <button className="knopf haupt" type="submit" disabled={laeuft}>
          {laeuft ? 'Wird geprüft …' : 'Anmelden'}
        </button>
      </form>
    </div>
  )
}

/** Angemeldet, aber kein Mitarbeiterdatensatz – dann gibt die Datenbank nichts her. */
export function KeinZugang({ email, abmelden }: { email?: string; abmelden: () => void }) {
  return (
    <div className="anmeldung">
      <form onSubmit={(e) => e.preventDefault()}>
        <h1>Kein Zugang</h1>
        <p className="hinweis">
          Das Konto <strong>{email ?? 'dieses Benutzers'}</strong> ist angemeldet,
          aber mit keinem aktiven Mitarbeiter verbunden. Die Datenbank gibt
          deshalb keine Daten heraus.
        </p>
        <p className="hinweis">
          Verbinden lässt sich das auf dem Server mit:
          <br />
          <code style={{ fontFamily: 'var(--schrift-fest)', fontSize: '0.8rem' }}>
            SELECT kanzlei.konto_verbinden('{email ?? 'e@mail'}', 'KÜRZEL');
          </code>
        </p>
        <button className="knopf" type="button" onClick={abmelden}>
          Abmelden
        </button>
      </form>
    </div>
  )
}
