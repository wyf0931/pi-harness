import { createRoot } from 'react-dom/client'
import { applyAppearance } from './Appearance.tsx'
import { App } from './App.tsx'
import { builtins } from './builtins.tsx'
import { startUiPlugins } from './plugins.tsx'
import './styles.css'

applyAppearance()
const stopUiPlugins = startUiPlugins(builtins)
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
if (import.meta.hot) import.meta.hot.dispose(() => {
  root.unmount()
  stopUiPlugins()
})
