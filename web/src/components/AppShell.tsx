import { ChartBarIcon, ClockIcon, Cog8ToothIcon, HomeIcon, ShieldCheckIcon, UsersIcon } from '@heroicons/react/24/solid'
import { GlassTabBar, GlassLayer } from '@ops/liquid-glass-ui'
import { previewPage, useRailGesture } from './railGesture'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PropsWithChildren,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { MOBILE_BREAKPOINT } from './useMediaQuery'
import { Link, matchPath, useLocation, useNavigate } from 'react-router-dom'

import type { AccountRuntime, SessionUser } from '@shared/contracts'
import { AppearanceControl, SceneBackdrop } from './Appearance'
import { matchesAccount } from '@/lib/accountSearch'
import { BrandMark } from './BrandMark'

import { Button, GlassInput } from './ui'
import { Dialog } from './Dialog'

const navigation = [
  { to: '/', label: '运维总览', short: '总览', icon: <HomeIcon /> },
  { to: '/accounts', label: '账号与分组', short: '账号', icon: <UsersIcon /> },
  { to: '/input-health', label: '输入健康', short: '审计', icon: <ShieldCheckIcon /> },
  { to: '/activity', label: '自动化活动', short: '活动', icon: <ClockIcon /> },
  { to: '/settings', label: '系统设置', short: '设置', icon: <Cog8ToothIcon /> },
  { to: '/resources', label: '资源监控', short: '资源', icon: <ChartBarIcon /> },
]

const routeItems = (desktop: boolean) => navigation.map(({ to, short, icon, label }) => ({
  value: to, label: short, icon,
  link: <Link to={to} draggable={false} aria-label={desktop ? label : short} title={label} />,
}))
const desktopItems = routeItems(true)
const mobileItems = routeItems(false)

const SWIPE_EDGE_GUARD = 24
const SWIPE_BLOCK_SELECTOR = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [data-no-swipe], [data-glass-host], [role="switch"], [role="slider"]'

interface SwipeGesture {
  touchId: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  startIndex: number
  axis: 'pending' | 'horizontal'
}

interface TouchPoint {
  identifier: number
  clientX: number
  clientY: number
}

function findTouch(touches: ReactTouchEvent<HTMLElement>['touches'], identifier: number): TouchPoint | null {
  for (let index = 0; index < touches.length; index += 1) {
    const touch = touches[index] ?? touches.item(index)
    if (touch?.identifier === identifier) return touch
  }
  return null
}

export function AppShell({
  user,
  accounts = [],
  onLogout,
  children,
  logoutBusy = false,
}: PropsWithChildren<{ user: SessionUser; accounts?: AccountRuntime[]; onLogout: () => void; logoutBusy?: boolean }>) {
  const [accountOpen, setAccountOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [pageEnterOffset, setPageEnterOffset] = useState<string | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const openCommand = () => setCommandOpen(true)
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('[role="dialog"]')
      ) {
        event.preventDefault()
        openCommand()
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  const activeNavigationIndex = Math.max(0, navigation.findIndex(({ to }) => matchPath(to, location.pathname)))
  const current = navigation[activeNavigationIndex]!
  useEffect(() => {
    document.title = `${current.label} · Sub2API`
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [current])
  const previousNavigationIndex = useRef(activeNavigationIndex)
  const pageTransitionDirection =
    activeNavigationIndex === previousNavigationIndex.current
      ? null
      : activeNavigationIndex > previousNavigationIndex.current
        ? 'next'
        : 'previous'
  const swipeGesture = useRef<SwipeGesture | null>(null)
  const suppressClickUntil = useRef(0)
  const workspaceInner = useRef<HTMLDivElement>(null)
  const mobileNav = useRef<HTMLElement>(null)
  const desktopGesture = useRailGesture()
  const mobileGesture = useRailGesture()
  const preview = (index: number | null) => previewPage(mobileNav.current?.querySelector('[data-glass-host]') ?? null, index)
  const snapBackTimer = useRef<number | null>(null)
  useEffect(() => {
    previousNavigationIndex.current = activeNavigationIndex
  }, [activeNavigationIndex])
  useEffect(
    () => () => {
      if (snapBackTimer.current !== null) window.clearTimeout(snapBackTimer.current)
    },
    [],
  )

  const resetDraggedPage = (animateBack: boolean) => {
    const page = workspaceInner.current
    preview(null)
    if (!page) return

    page.classList.remove('workspace__inner--dragging')
    if (!animateBack) {
      page.classList.remove('workspace__inner--snapping')
      page.style.removeProperty('--page-drag-x')
      page.style.removeProperty('--page-drag-opacity')
      return
    }

    page.classList.add('workspace__inner--snapping')
    page.getBoundingClientRect()
    page.style.setProperty('--page-drag-x', '0px')
    page.style.setProperty('--page-drag-opacity', '1')
    if (snapBackTimer.current !== null) window.clearTimeout(snapBackTimer.current)
    snapBackTimer.current = window.setTimeout(() => {
      page.classList.remove('workspace__inner--snapping')
      page.style.removeProperty('--page-drag-x')
      page.style.removeProperty('--page-drag-opacity')
      snapBackTimer.current = null
    }, 380)
  }

  const cancelPageSwipe = () => {
    const gesture = swipeGesture.current
    swipeGesture.current = null
    if (gesture) resetDraggedPage(gesture.axis === 'horizontal')
  }

  const startPageSwipe = (event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) return cancelPageSwipe()
    if (!window.matchMedia(MOBILE_BREAKPOINT).matches) return
    if (document.querySelector('[role="dialog"]')) return
    if (event.target instanceof Element && event.target.closest(SWIPE_BLOCK_SELECTOR)) return
    const touch = event.touches[0] ?? event.touches.item(0)
    if (!touch) return
    const viewportWidth = document.documentElement.clientWidth
    if (touch.clientX <= SWIPE_EDGE_GUARD || touch.clientX >= viewportWidth - SWIPE_EDGE_GUARD) return
    swipeGesture.current = {
      touchId: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      startIndex: activeNavigationIndex,
      axis: 'pending',
    }
  }

  const trackPageSwipe = (event: ReactTouchEvent<HTMLElement>) => {
    const gesture = swipeGesture.current
    if (!gesture) return
    if (event.touches.length !== 1) return cancelPageSwipe()
    const touch = findTouch(event.touches, gesture.touchId)
    if (!touch) return
    gesture.lastX = touch.clientX
    gesture.lastY = touch.clientY
    const rawDistanceX = gesture.lastX - gesture.startX
    const distanceX = Math.abs(rawDistanceX)
    const distanceY = Math.abs(gesture.lastY - gesture.startY)

    if (gesture.axis === 'pending') {
      if (Math.max(distanceX, distanceY) < 8) return
      if (distanceY >= distanceX) {
        swipeGesture.current = null
        return
      }
      gesture.axis = 'horizontal'
      workspaceInner.current?.classList.add('workspace__inner--dragging')
    }

    if (event.cancelable) event.preventDefault()
    const viewportWidth = document.documentElement.clientWidth
    const atStartBoundary = gesture.startIndex === 0 && rawDistanceX > 0
    const atEndBoundary = gesture.startIndex === navigation.length - 1 && rawDistanceX < 0
    const draggedDistanceX = atStartBoundary || atEndBoundary ? rawDistanceX * 0.22 : rawDistanceX
    const dragProgress = Math.min(1, Math.abs(draggedDistanceX) / viewportWidth)
    const page = workspaceInner.current
    page?.style.setProperty('--page-drag-x', `${draggedDistanceX}px`)
    page?.style.setProperty('--page-drag-opacity', String(1 - dragProgress * 0.16))
    const indicatorIndex = Math.min(
      navigation.length - 1,
      Math.max(0, gesture.startIndex - draggedDistanceX / viewportWidth),
    )
    preview(indicatorIndex)
  }

  const finishPageSwipe = (event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length) return cancelPageSwipe()
    const gesture = swipeGesture.current
    swipeGesture.current = null
    if (!gesture) return
    const touch = findTouch(event.changedTouches, gesture.touchId)
    const distanceX = (touch?.clientX ?? gesture.lastX) - gesture.startX
    const viewportWidth = document.documentElement.clientWidth
    const minimumDistance = Math.min(96, Math.max(54, viewportWidth * 0.18))
    const nextIndex = gesture.startIndex + (distanceX < 0 ? 1 : -1)
    const destination = navigation[nextIndex]
    if (gesture.axis !== 'horizontal' || Math.abs(distanceX) < minimumDistance || !destination) {
      resetDraggedPage(gesture.axis === 'horizontal')
      return
    }

    suppressClickUntil.current = performance.now() + 400
    const remainingDistance = distanceX < 0 ? viewportWidth + distanceX : -viewportWidth + distanceX
    setPageEnterOffset(`${remainingDistance}px`)
    resetDraggedPage(false)
    navigate(destination.to)
  }

  return (
    <div className="app-shell">
      <SceneBackdrop />
      <a className="skip-link" href="#workspace-content">
        跳到主内容
      </a>
      <header className="workspace-bar">
        <div className="brand-lockup">
          <BrandMark />
          <strong>Sub2API <span className="brand-suffix">Ops</span></strong>
        </div>
        <nav className="navigation" aria-label="主导航" {...desktopGesture}>
          <GlassTabBar className="module-bar" aria-label="主导航" items={desktopItems} value={current.to} />
        </nav>
        <div className="workspace-tools" data-glass-host="">
          <GlassLayer swell={false} />
          <button
            type="button"
            onClick={openCommand}
            aria-label="快速跳转"
            aria-keyshortcuts="Meta+K Control+K"
            title={navigator.platform.includes('Mac') ? '快速跳转 ⌘ K' : '快速跳转 Ctrl K'}
          >
            搜索
          </button>
          <AppearanceControl />
          <button
            type="button"
            aria-label="账户菜单"
            aria-haspopup="dialog"
            aria-expanded={accountOpen}
            disabled={logoutBusy}
            onClick={() => setAccountOpen(true)}
            title={user.username}
          >
            账户
          </button>
        </div>
      </header>
      <main
        className="workspace"
        data-page={current.to === '/' ? 'overview' : 'detail'}
        onTouchStart={startPageSwipe}
        onTouchMove={trackPageSwipe}
        onTouchEnd={finishPageSwipe}
        onTouchCancel={cancelPageSwipe}
        onClickCapture={(event) => {
          if (performance.now() >= suppressClickUntil.current) return
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        <div
          id="workspace-content"
          tabIndex={-1}
          ref={workspaceInner}
          key={current.to}
          className={`workspace__inner${pageTransitionDirection ? ` workspace__inner--enter-${pageTransitionDirection}` : ''}`}
          style={pageEnterOffset ? ({ '--page-enter-offset': pageEnterOffset } as CSSProperties) : undefined}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setPageEnterOffset(null)
          }}
        >
          {children}
        </div>
      </main>
      <nav ref={mobileNav} className="mobile-nav" aria-label="移动端导航"
        onClick={() => setPageEnterOffset(null)} {...mobileGesture}>
        <GlassTabBar className="module-bar" aria-label="移动端导航" items={mobileItems} value={current.to} />
      </nav>
      {accountOpen && (
        <Dialog title="当前账户" onClose={() => setAccountOpen(false)}>
          <div className="account-menu-body">
            <div>
              <strong>{user.username}</strong>
              <p>{user.email}</p>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setAccountOpen(false)
                onLogout()
              }}
            >
              退出当前账号
            </Button>
          </div>
        </Dialog>
      )}
      {commandOpen && <QuickJump accounts={accounts} onClose={() => setCommandOpen(false)} />}
    </div>
  )
}

type Destination = Pick<(typeof navigation)[number], 'to' | 'label'> & { account?: AccountRuntime }

function QuickJump({ accounts, onClose }: { accounts: AccountRuntime[]; onClose: () => void }) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [index, setIndex] = useState(0)
  const keyword = search.trim().toLowerCase()
  const items: Destination[] = navigation.filter((item) => item.label.includes(keyword) || item.short.includes(keyword))
  if (keyword) {
    for (const account of accounts) {
      if (matchesAccount(account, keyword)) {
        items.push({ to: '/accounts', label: account.label, account })
      }
    }
  }
  const active = Math.min(index, items.length - 1)
  const go = ({ to, account }: Destination) => {
    navigate(to, { state: account ? { accountKey: account.key } : null })
    onClose()
  }
  const results = useRef<HTMLDivElement>(null)
  useEffect(() => {
    results.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active, keyword])
  return (
    <Dialog title="快速跳转" onClose={onClose} initialFocus="[data-autofocus]" className="command-dialog">
      <GlassInput search className="command-input"
        data-autofocus
        aria-label="搜索功能"
        placeholder="搜索页面、账号、邮箱或 ID"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value)
          setIndex(0)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !items.length) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
          }
          if (event.key === 'Enter' && items[active]) go(items[active])
        }}
      />
      <div ref={results} className="command-results">
        {items.map((item, i) => (
          <button
            type="button"
            key={item.account ? 'account-' + item.account.key : item.to}
            className={i === active ? 'is-selected' : ''}
            onFocus={() => setIndex(i)}
            onClick={() => go(item)}
          >
            <span>
              {item.label}
              {item.account && (
                <small>
                  {item.account.email} · #{item.account.accountId ?? '—'}
                </small>
              )}
            </span>
          </button>
        ))}
        {!items.length && <p className="quiet-empty">没有匹配的页面或账号</p>}
      </div>
    </Dialog>
  )
}
