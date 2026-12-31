import { useEffect, useState, type FormEvent } from 'react'
import { Anmeldung } from '../anmeldung/Anmeldung'
import { Lade } from '../bausteine/Bausteine'
import { supabase } from '../lib/supabase'

/** Vor der Anmeldung: Gibt es noch kein Konto, kommt zuerst die Einrichtung. */
export function Zugang() {
  const [offen, setOffen] = useState<boolean | null>(null)
  useEffect(() => {
    // Fehlt die Funktion in der Datenbank, bleibt es bei der Anmeldung.
    supabase.schema('public').rpc('einrichtung_offen').then(({ data }) => setOffen(data === true))
  }, [])
  if (offen === null) return <Lade was="Anmeldung" />
  return offen ? <Einrichtung fertig={() => setOffen(false)} /> : <Anmeldung />
}

function Einrichtung({ fertig }: { fertig: () => void }) {
  const [fehler, setFehler] = useState<string | null>(null)
  const [laeuft, setLaeuft] = useState(false)

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const wert = (n: string) => String(f.get(n) ?? '')
    if (wert('passwort') !== wert('wiederholung')) return setFehler('Die beiden Passwörter stimmen nicht überein.')
    setLaeuft(true)
    setFehler(null)
    const konto = { email: wert('email').trim(), passwort: wert('passwort') }
    const { error } = await supabase.schema('public').rpc('einrichten', { name: wert('name'), kuerzel: wert('kuerzel'), ...konto })
    if (error) {
      setFehler(error.message)
      return setLaeuft(false)
    }
    // Danach übernimmt SitzungsRahmen. Klappt das Anmelden nicht, bleibt die Anmeldeseite.
    const { error: abgelehnt } = await supabase.auth.signInWithPassword({ email: konto.email, password: konto.passwort })
    if (abgelehnt) fertig()
  }

  return (
    <div className="anmeldung">
      <form onSubmit={absenden}>
        <h1>Willkommen</h1>
        <p className="hinweis">Lege dein Konto an. Du verwaltest damit die Kanzlei und kannst gleich loslegen.</p>
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        <label htmlFor="name">Name<input id="name" name="name" autoComplete="name" required autoFocus /></label>
        <label htmlFor="kuerzel">Kürzel<input id="kuerzel" name="kuerzel" autoComplete="off" required maxLength={5} aria-describedby="kuerzel-hilfe" /></label>
        <p className="hinweis" id="kuerzel-hilfe">Steht in Akten und Fristen, zum Beispiel AB.</p>
        <label htmlFor="email">E-Mail-Adresse<input id="email" name="email" type="email" autoComplete="username" required /></label>
        <label htmlFor="passwort">Passwort<input id="passwort" name="passwort" type="password" autoComplete="new-password" required minLength={12} aria-describedby="passwort-hilfe" /></label>
        <p className="hinweis" id="passwort-hilfe">Mindestens 12 Zeichen.</p>
        <label htmlFor="wiederholung">Passwort wiederholen<input id="wiederholung" name="wiederholung" type="password" autoComplete="new-password" required /></label>
        <button className="knopf haupt" type="submit" disabled={laeuft}>{laeuft ? 'Wird eingerichtet …' : 'Konto anlegen'}</button>
      </form>
    </div>
  )
}
