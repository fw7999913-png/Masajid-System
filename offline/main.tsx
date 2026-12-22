import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { App } from '../src/app/App'
import '../src/app/styles/global.css'

// The shared skip link normally uses an HTML fragment. Reserve the fragment for
// HashRouter here, and focus the same target without changing the preview route.
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('a[href="#main-content"]')) {
    event.preventDefault()
    document.getElementById('main-content')?.focus()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter><App previewDashboard /></HashRouter>
  </StrictMode>,
)
