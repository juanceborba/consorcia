// frontend/src/main.jsx — ConsorcIA
// Entry point: TanStack Query (S2-04) + React Router 7 en modo data router
// (createBrowserRouter, S2-06: habilita useBlocker para confirmar salida con
// cambios sin guardar en formularios) + estilos globales (Tailwind 4 +
// shadcn/ui). /login es pública; el resto pasa por RequireAuth (S1-11) y
// AppLayout (S1-12).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { queryClient } from '@/lib/query-client';
import { Toaster } from '@/components/ui/sonner';
import RequireAuth from '@/components/auth/RequireAuth';
import RequireRole from '@/components/auth/RequireRole';
import RequireStaff from '@/components/auth/RequireStaff';
import AppLayout from '@/components/layout/AppLayout';
import MisUnidadesPage from '@/pages/MisUnidadesPage';
import LoginPage from '@/pages/LoginPage';
import RegisterPage from '@/pages/RegisterPage';
import InvitacionPage from '@/pages/InvitacionPage';
import PrototipoIngestaPage from '@/pages/PrototipoIngestaPage';
import MesaDeIngestaPage from '@/pages/ingesta/MesaDeIngestaPage';
import DashboardPage from '@/pages/DashboardPage';
import EdificiosPage from '@/pages/EdificiosPage';
import EdificioNuevoPage from '@/pages/EdificioNuevoPage';
import EdificioDetallePage from '@/pages/EdificioDetallePage';
import EdificioOverviewTab from '@/pages/edificio/EdificioOverviewTab';
import EdificioUnidadesTab from '@/pages/edificio/EdificioUnidadesTab';
import EdificioGastosTab from '@/pages/edificio/EdificioGastosTab';
import EdificioLiquidacionesTab from '@/pages/edificio/EdificioLiquidacionesTab';
import LiquidacionPreviewTab from '@/pages/edificio/LiquidacionPreviewTab';
import EdificioConfiguracionTab from '@/pages/edificio/EdificioConfiguracionTab';
import ConfiguracionUsuariosPage from '@/pages/configuracion/ConfiguracionUsuariosPage';
import ProveedoresPage from '@/pages/configuracion/ProveedoresPage';
import ReportesPage from '@/pages/reportes/ReportesPage';
import ReporteGastosPage from '@/pages/reportes/ReporteGastosPage';
import RubrosPage from '@/pages/configuracion/RubrosPage';
import './index.css';

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  // Alta de una administración nueva (S4-08): único auto-registro del MVP.
  { path: '/register', element: <RegisterPage /> },
  // Activación por invitación (S4-08): PÚBLICA — el token del link es la única
  // credencial que tiene el invitado (PRD-04-11 §4.5).
  { path: '/invitacion/:token', element: <InvitacionPage /> },
  // Prototipo EPIC-02 (B2+B4): visor PDF con capa de resaltado sobre las
  // coordenadas de pdf-inspector. Top-level para tener pantalla completa.
  { path: '/prototipo/ingesta', element: <PrototipoIngestaPage /> },
  {
    // Rutas privadas: guard de auth + layout con sidebar/header
    element: <RequireAuth />,
    children: [
      // Mesa de Ingesta (S5-B, EPIC-02): pantalla completa, FUERA del layout
      // de la app (B1) — la revisión necesita el documento grande.
      { path: '/ingesta', element: <MesaDeIngestaPage /> },
      {
        element: <AppLayout />,
        children: [
          // Vista de solo lectura del residente (S4-12, #58). Fuera de
          // RequireStaff: también la puede abrir un staff que además tenga UFs
          // a su nombre.
          { path: '/mis-unidades', element: <MisUnidadesPage /> },
          {
            // Backoffice: el residente puro no tiene organización activa, así
            // que estas rutas responderían 403 en cadena. RequireStaff lo
            // manda a /mis-unidades (#58, BUG 2).
            element: <RequireStaff />,
            children: [
              { path: '/', element: <DashboardPage /> },
              { path: '/edificios', element: <EdificiosPage /> },
              {
                // Alta de edificio: solo org_admin/superadmin (qa S2 #1). El
                // backend ya devuelve 403 al resto; esto evita mostrar un form
                // que siempre falla al submit.
                element: <RequireRole roles={['org_admin', 'superadmin']} />,
                children: [
                  { path: '/edificios/nuevo', element: <EdificioNuevoPage /> },
                  // Backoffice de staff (S4-07, PRD-04-11 §4): administrar
                  // usuarios es exclusivo de org_admin (Cerbos `staff` no le da
                  // al gestor ni lectura de la nómina): va detrás del guard.
                  {
                    path: '/configuracion/usuarios',
                    element: <ConfiguracionUsuariosPage />,
                  },
                ],
              },
              // Módulo Reportes (S3-16): hub + reportes del negocio
              // (PRD-07-03 §2.1). Bajo `RequireStaff` y NO bajo `RequireRole`
              // desde S3-22: el tablero de gastos se abre con el alcance de un
              // edificio, que el gestor lee igual que su listado; lo que sigue
              // siendo de org_admin y Business+ es la opción "Todos los
              // edificios", y ese gate lo aplica el backend (precisión 9 de
              // PRD-04-02 §3.4) mientras la UI la ofrece deshabilitada.
              { path: '/reportes', element: <ReportesPage /> },
              { path: '/reportes/gastos', element: <ReporteGastosPage /> },
              // Directorio de proveedores y árbol de rubros (S3-14,
              // PRD-04-02 §1.3/§1.4). A diferencia de /configuracion/usuarios NO
              // van detrás de RequireRole: las policies `proveedor.yaml` y
              // `rubro.yaml` le dan READ al gestor, así que la pantalla le
              // responde 200 y solo se le ocultan las acciones de escritura.
              { path: '/configuracion/proveedores', element: <ProveedoresPage /> },
              { path: '/configuracion/rubros', element: <RubrosPage /> },
              {
                // Detalle con tabs anidados (S2-07, PRD-07-03 §2):
                // /edificios/:id redirige a /unidades (tab default).
                path: '/edificios/:id',
                element: <EdificioDetallePage />,
                children: [
                  { index: true, element: <Navigate to="unidades" replace /> },
                  { path: 'overview', element: <EdificioOverviewTab /> },
                  { path: 'unidades', element: <EdificioUnidadesTab /> },
                  // Tab de gastos (S3-07). Ruta hija según la convención de
                  // PRD-07-03 §2.2; ver decisión 1 en EdificioGastosTab.jsx.
                  { path: 'gastos', element: <EdificioGastosTab /> },
                  // Liquidaciones (S3-09): lista + preview. La preview es una
                  // ruta propia y no un estado de la lista (decisión 2 de
                  // EdificioLiquidacionesTab.jsx): se linkea desde el diálogo de
                  // generación y desde el error de período ya liquidado.
                  {
                    path: 'liquidaciones',
                    element: <EdificioLiquidacionesTab />,
                  },
                  {
                    path: 'liquidaciones/:liquidacionId',
                    element: <LiquidacionPreviewTab />,
                  },
                  {
                    path: 'configuracion',
                    element: <EdificioConfiguracionTab />,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  </React.StrictMode>,
);
