import { BrowserRouter, Routes, Route } from 'react-router-dom'
import Home from './pages/Home'
import Dflow from './pages/Dflow'

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/dflow" element={<Dflow />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
