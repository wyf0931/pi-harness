import { createRoot } from 'react-dom/client'
import { applyAppearance } from './Appearance.tsx'
import { App } from './App.tsx'
import { builtins } from './builtins.tsx'
import { browserContext } from './plugins.tsx'
import './styles.css'

applyAppearance()
const plugins = builtins.map(plugin => browserContext.plugin({ inject: ['uiSlots'], apply: plugin }))
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
if (import.meta.hot) import.meta.hot.dispose(() => {
  root.unmount()
  void Promise.all(plugins.map(plugin => plugin.dispose()))
})
