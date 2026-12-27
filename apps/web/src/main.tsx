import { createRoot } from 'react-dom/client'
import { applyAppearance } from './Appearance.tsx'
import { applyLocale } from './i18n/index.ts'
import { installInputModality } from './input-modality.ts'
import { installExternalLinkHandler } from './external-links.ts'
import { installImeCompositionTracking } from './keyboard.ts'
import { App } from './App.tsx'
import { builtins } from './builtins.tsx'
import { startUiPlugins } from './plugins.tsx'
import { ToastProvider } from './Toast.tsx'
import './styles.css'

installInputModality()
installExternalLinkHandler()
installImeCompositionTracking()
applyAppearance()
applyLocale()
const stopUiPlugins = startUiPlugins(builtins)
const root = createRoot(document.getElementById('root')!)
root.render(<ToastProvider><App /></ToastProvider>)
if (import.meta.hot) import.meta.hot.dispose(() => {
  root.unmount()
  stopUiPlugins()
})
