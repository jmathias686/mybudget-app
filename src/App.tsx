import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { AppShell } from './components/AppShell'
import { Spinner } from './components/ui'
import { ForcedPasswordChangePage, LoginPage, SetupPage } from './pages/AuthPages'
import { BudgetProvider } from './state/budget'
import { SessionProvider, useSession } from './state/session'

// Pages (and Recharts) load only after unlock, keeping the login bundle small.
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const TransactionsPage = lazy(() => import('./pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage })))
const PlanPage = lazy(() => import('./pages/PlanPage').then((m) => ({ default: m.PlanPage })))
const SharedPage = lazy(() => import('./pages/SharedPage').then((m) => ({ default: m.SharedPage })))
const GoalsPage = lazy(() => import('./pages/GoalsPage').then((m) => ({ default: m.GoalsPage })))
const RecurringPage = lazy(() => import('./pages/RecurringPage').then((m) => ({ default: m.RecurringPage })))
const InsightsPage = lazy(() => import('./pages/InsightsPage').then((m) => ({ default: m.InsightsPage })))
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })))
const MortgagePage = lazy(() => import('./pages/MortgagePage').then((m) => ({ default: m.MortgagePage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

function AppRoutes() {
  const { session } = useSession()

  if (session.status === 'resuming')
    return (
      <div className="center-screen">
        <Spinner label="Unlocking…" />
      </div>
    )
  if (session.status === 'locked') {
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  }
  if (session.mustChangePassword) return <ForcedPasswordChangePage />

  return (
    <BudgetProvider>
      <AppShell>
        <Suspense fallback={<Spinner label="Loading…" />}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/transactions" element={<TransactionsPage />} />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/shared" element={<SharedPage />} />
            <Route path="/goals" element={<GoalsPage />} />
            <Route path="/mortgage" element={<MortgagePage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/recurring" element={<RecurringPage />} />
            <Route path="/insights" element={<InsightsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </BudgetProvider>
  )
}

export default function App() {
  return (
    <HashRouter>
      <SessionProvider>
        <AppRoutes />
      </SessionProvider>
    </HashRouter>
  )
}
