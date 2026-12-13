import { lazy, Suspense, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import type { DashboardResponse, SessionUser } from '@shared/contracts'
import { AppShell } from '@/components/AppShell'
import { Button, ErrorPanel, LoadingScreen } from '@/components/ui'
import { ApiError, api } from '@/lib/api'

const OverviewPage = lazy(() => import('@/pages/OverviewPage').then((page) => ({ default: page.OverviewPage })))

const AccountsPage = lazy(() => import('@/pages/AccountsPage').then((page) => ({ default: page.AccountsPage })))
const InputHealthPage = lazy(() =>
  import('@/pages/InputHealthPage').then((page) => ({ default: page.InputHealthPage })),
)
const ActivityPage = lazy(() => import('@/pages/ActivityPage').then((page) => ({ default: page.ActivityPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((page) => ({ default: page.SettingsPage })))
const ResourcesPage = lazy(() => import('@/pages/ResourcesPage').then((page) => ({ default: page.ResourcesPage })))
const LoginPage = lazy(() => import('@/pages/LoginPage').then((page) => ({ default: page.LoginPage })))

function Console({
  user,
  initialDashboard,
  onLogout,
  logoutBusy,
  logoutError,
}: {
  user: SessionUser
  initialDashboard?: DashboardResponse
  onLogout: () => void
  logoutBusy: boolean
  logoutError: string | undefined
}) {
  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.dashboard,
    ...(initialDashboard ? { initialData: initialDashboard, initialDataUpdatedAt: Date.now() } : {}),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })
  if (dashboard.isPending) return <LoadingScreen />
  if (dashboard.error && !dashboard.data)
    return (
      <div className="fatal-wrap">
        <ErrorPanel message={dashboard.error.message} onRetry={() => void dashboard.refetch()} />
      </div>
    )
  return (
    <AppShell user={user} accounts={dashboard.data.accounts} onLogout={onLogout} logoutBusy={logoutBusy}>
      {logoutError && (
        <div className="form-error" role="alert">
          退出失败：{logoutError}，请重试。
        </div>
      )}
      {dashboard.error && (
        <div className="stale-data-notice" role="alert">
          自动刷新失败，当前展示上次成功获取的数据。
          <Button variant="quiet" onClick={() => void dashboard.refetch()}>
            重试
          </Button>
        </div>
      )}
      <Routes>
        <Route
          path="/resources"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <ResourcesPage />
            </Suspense>
          }
        />
        <Route
          path="/"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <OverviewPage dashboard={dashboard.data} />
            </Suspense>
          }
        />
        <Route
          path="/accounts"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <AccountsPage dashboard={dashboard.data} />
            </Suspense>
          }
        />
        <Route
          path="/input-health"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <InputHealthPage retention={dashboard.data.config.promptAudit} />
            </Suspense>
          }
        />
        <Route
          path="/activity"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <ActivityPage dashboard={dashboard.data} />
            </Suspense>
          }
        />
        <Route
          path="/settings"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <SettingsPage dashboard={dashboard.data} />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  )
}

export function App() {
  const queryClient = useQueryClient()
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null)
  // OAuth 回调先由登录页清除地址中的凭据。后续登录成功直接使用交换得到的身份。
  const [callback] = useState(() => window.location.pathname.endsWith('/auth/callback'))
  const bootstrap = useQuery({
    queryKey: ['bootstrap'],
    queryFn: api.bootstrap,
    enabled: !callback && !sessionUser,
    staleTime: Infinity,
    retry: false,
    refetchInterval: ({ state: { error } }) =>
      error && (!(error instanceof ApiError) || error.status >= 500) ? 15_000 : false,
  })
  const user = sessionUser ?? bootstrap.data?.user ?? null
  useEffect(() => {
    const handleUnauthorized = () => {
      setSessionUser(null)
      queryClient.setQueryData(['bootstrap'], null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'bootstrap' })
    }
    window.addEventListener('sub2api-ops:unauthorized', handleUnauthorized)
    return () => window.removeEventListener('sub2api-ops:unauthorized', handleUnauthorized)
  }, [queryClient])
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      setSessionUser(null)
      queryClient.setQueryData(['bootstrap'], null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'bootstrap' })
    },
  })
  const basename = import.meta.env.BASE_URL.replace(/\/$/, '') || '/'
  const failure = bootstrap.error
  if (!user && failure && !(failure instanceof ApiError && failure.sessionRevoked)) {
    return (
      <main className="session-recovery">
        <ErrorPanel message={failure.message} onRetry={() => void bootstrap.refetch()} />
      </main>
    )
  }

  return (
    <BrowserRouter basename={basename}>
      {bootstrap.isPending && !callback && !sessionUser ? (
        <LoadingScreen />
      ) : user ? (
        <Console
          user={user}
          {...(bootstrap.data ? { initialDashboard: bootstrap.data.dashboard } : {})}
          onLogout={() => logout.mutate()}
          logoutBusy={logout.isPending}
          logoutError={logout.error?.message}
        />
      ) : (
        <Suspense fallback={<LoadingScreen />}>
          <LoginPage onAuthenticated={(authenticated) => setSessionUser(authenticated)} />
        </Suspense>
      )}
      {!user && failure instanceof ApiError && failure.status === 403 && (
        <div className="session-warning" role="alert">
          {failure.message}
        </div>
      )}
    </BrowserRouter>
  )
}
