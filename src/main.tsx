import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { ThemeProvider } from './hooks/useTheme'
import { DialogProvider } from './components/ui/Dialogs'
import { rememberInviteFromAddress } from './lib/invites'

// An invite link (#join=…) is kept through signing in, and taken out of the address bar
rememberInviteFromAddress()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DialogProvider>
        <App />
      </DialogProvider>
    </ThemeProvider>
  </StrictMode>,
)
