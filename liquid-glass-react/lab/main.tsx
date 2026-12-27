import { createRoot } from 'react-dom/client'
import '../dist/style.css'
import './demo.css'
import { Demo } from './Demo'

createRoot(document.getElementById('root')!).render(<Demo />)
