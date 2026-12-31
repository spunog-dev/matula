import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { SitzungsRahmen } from '../anmeldung/Sitzung'
import { App } from './App'
import './neu.css'

createRoot(document.getElementById('wurzel')!).render(
  <HashRouter>
    <SitzungsRahmen>
      <App />
    </SitzungsRahmen>
  </HashRouter>,
)
