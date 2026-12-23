import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { ConnectedApp } from './app/ConnectedApp'
import { registerPwaServiceWorker } from './shared/lib/pwa'
import './app/styles/global.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><ConnectedApp /></BrowserRouter>
  </StrictMode>,
)

registerPwaServiceWorker()
