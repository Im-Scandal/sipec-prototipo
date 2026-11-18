import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import './styles.css';
import Inicio from './pages/Inicio.jsx';
import Comensal from './pages/Comensal.jsx';
import Cocina from './pages/Cocina.jsx';
import Admin from './pages/Admin.jsx';

// HashRouter: funciona servido como estático bajo /v2/ sin configurar reescrituras en el gateway.
const router = createHashRouter([
  { path: '/', element: <Inicio /> },
  { path: '/comensal', element: <Comensal /> },
  { path: '/cocina', element: <Cocina /> },
  { path: '/admin', element: <Admin /> },
]);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
