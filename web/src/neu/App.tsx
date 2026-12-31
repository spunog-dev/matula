import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { KeinZugang } from '../anmeldung/Anmeldung'
import { useSitzung } from '../anmeldung/Sitzung'
import { Lade } from '../bausteine/Bausteine'
import { useAbfrage } from '../lib/abfrage'
import { supabase } from '../lib/supabase'
import { Archiv } from '../seiten/Archiv'
import { Dokumente } from '../seiten/Dokumente'
import { Forderungen } from '../seiten/Forderungen'
import { KontaktDetail } from '../seiten/KontaktDetail'
import { Kontakte } from '../seiten/Kontakte'
import { Papierkorb } from '../seiten/Papierkorb'
import { Termine } from '../seiten/Termine'
import { AkteSeite } from './Akte'
import { AktenListe } from './Akten'
import { Brief } from './Brief'
import { Zugang } from './Einrichtung'
import { NeuesMandat } from './NeuesMandat'
import { Meldungen } from './stand'
import { Stapel } from './Stapel'
import { Start, Suche } from './Suche'

const Zeichen = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

const BEREICHE: [string, string, string][] = [
  ['/', 'Suche', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4.5 4.5'],
  ['/stapel', 'Stapel', 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5'],
  ['/akten', 'Akten', 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  ['/kontakte', 'Kontakte', 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5 20a7 7 0 0 1 14 0'],
  ['/kalender', 'Kalender', 'M5 5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4'],
  ['/geld', 'Geld', 'M18 6a7 7 0 1 0 0 12M4 10.5h9M4 13.5h8'],
]

export function App() {
  const { sitzung, mitarbeiter, laedt, abmelden } = useSitzung()
  const [dunkel, setDunkel] = useState(() => localStorage.getItem('neu-dunkel') === 'true')
  useEffect(() => {
    document.documentElement.dataset.thema = dunkel ? 'dunkel' : 'hell'
    localStorage.setItem('neu-dunkel', String(dunkel))
  }, [dunkel])

  if (laedt) return <Lade was="Sitzung" />
  if (!sitzung) return <Zugang />
  if (!mitarbeiter?.aktiv) return <KeinZugang email={sitzung.user.email} abmelden={() => void abmelden()} />
  return (
    <Meldungen>
      <Rahmen
        fuss={
          <>
            <button type="button" onClick={() => setDunkel(!dunkel)}><Zeichen d={dunkel ? 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2M12 20v2M2 12h2M20 12h2' : 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'} />{dunkel ? 'Hell' : 'Dunkel'}</button>
            <button type="button" onClick={() => void abmelden()}><Zeichen d="M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9" />Abmelden</button>
          </>
        }
      />
    </Meldungen>
  )
}

function Rahmen({ fuss }: { fuss: ReactNode }) {
  const { pathname } = useLocation()
  const gehe = useNavigate()
  const [runde, setRunde] = useState(0)
  useEffect(() => {
    const neu = () => setRunde((r) => r + 1)
    window.addEventListener('stapel', neu)
    return () => window.removeEventListener('stapel', neu)
  }, [])
  const stapel = useAbfrage<number>(
    async () => {
      const { count, error } = await supabase.from('nachricht').select('id', { count: 'exact', head: true }).eq('richtung', 'eingang').is('gesichtet_am', null)
      return { data: count, error }
    },
    [pathname, runde],
  )
  useEffect(() => {
    window.scrollTo(0, 0)
    // Auf kleinen Bildschirmen steht das Aktenblatt vor dem Dokument, ein Treffer soll trotzdem gleich zu sehen sein.
    if (window.innerWidth <= 1180 && window.location.hash.includes('dok=')) document.getElementById('seite')?.scrollIntoView()
  }, [pathname])
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('.dialog')) {
        e.preventDefault()
        gehe('/')
        setTimeout(() => document.getElementById('suchfeld')?.focus())
      }
    }
    document.addEventListener('keydown', taste)
    return () => document.removeEventListener('keydown', taste)
  }, [gehe])

  return (
    <div className="app">
      <nav aria-label="Bereiche">
        {BEREICHE.map(([zu, name, d]) => (
          <NavLink key={zu} to={zu} end={zu === '/'} className={({ isActive }) => (isActive || (zu === '/' && pathname === '/suche') ? 'an' : '')}>
            <Zeichen d={d} />{name}{zu === '/stapel' && !!stapel.daten && <b>{stapel.daten.toLocaleString('de-DE')}</b>}
          </NavLink>
        ))}
        {fuss}
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Start />} />
          <Route path="/suche" element={<Suche />} />
          <Route path="/stapel" element={<Stapel />} />
          <Route path="/akten" element={<AktenListe />} />
          <Route path="/akten/neu" element={<NeuesMandat />} />
          <Route path="/akten/:id" element={<AkteSeite />} />
          <Route path="/akten/:id/brief" element={<Brief />} />
          <Route path="/kontakte" element={<Kontakte />} />
          <Route path="/kontakte/:id" element={<KontaktDetail />} />
          <Route path="/kalender" element={<Termine />} />
          <Route path="/geld" element={<Forderungen />} />
          <Route path="/dokumente" element={<Dokumente />} />
          <Route path="/archiv" element={<Archiv />} />
          <Route path="/papierkorb" element={<Papierkorb />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}
