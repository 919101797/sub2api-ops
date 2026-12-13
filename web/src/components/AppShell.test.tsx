import { readFileSync } from 'node:fs'
import { GlassSwitch, GlassSegmentedControl } from '@liquid-glass/react'
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router-dom'

import { SCENE_TOGGLE_EVENT } from './scenes/sceneInteraction'
import { AppearanceProvider } from './Appearance'
import { AppShell } from './AppShell'
import { dashboardFixture } from '@/test/fixtures'
import { AccountsPage } from '@/pages/AccountsPage'
import { PageHeading } from './ui'


function CurrentPath() {
  return <output aria-label="当前路径">{useLocation().pathname}</output>
}

const user = { id: 1, email: 'operator@example.com', username: 'operator', role: 'admin' as const }
const touch = (identifier: number, clientX: number, clientY: number) => ({ identifier, clientX, clientY })

describe('AppShell mobile swipe navigation', () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    })
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(max-width: 820px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })))
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('场景-008-50：桌面与手机共用工具栏，只有主动选择场景才加载画布，切回简洁后卸载', async () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
      <MemoryRouter><AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell></MemoryRouter>
    </AppearanceProvider>)
    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('navigation', { name: '主导航' })).toBeVisible()
    expect(header.getByRole('button', { name: '快速跳转' })).toBeVisible()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.querySelector('canvas')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '外观设置' }))
    const dialog = within(screen.getByRole('dialog', { name: '外观设置' }))
    expect(dialog.queryByRole('group', { name: '静态背景' })).toBeNull()
    expect(dialog.queryByRole('button', { name: /^(简洁|湖畔|关闭场景)$/ })).toBeNull()
    expect(dialog.getAllByRole('button', { name: /^选择.+皮肤$/ })).toHaveLength(9)
    const eclipse = dialog.getByRole('button', { name: '选择日蚀皮肤' })
    fireEvent.click(eclipse)
    await waitFor(() => expect(document.querySelector('.visual-hero canvas')).toBeInTheDocument())
    const off = dialog.getByRole('button', { name: '关闭场景' })
    off.focus()
    fireEvent.click(off)
    expect(eclipse).toHaveFocus()
    expect(dialog.queryByRole('button', { name: '关闭场景' })).toBeNull()
    expect(document.querySelector('.visual-hero')).toBeNull()
    expect(document.documentElement.dataset.style).toBe('plain')
  })

  it('场景-008-67：主菜单用实心符号配短标签，工具条保留文字和快捷操作', async () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
      <MemoryRouter><AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell></MemoryRouter>
    </AppearanceProvider>)
    for (const name of ['主导航', '移动端导航']) {
      const nav = screen.getByRole('navigation', { name })
      const links = within(nav).getAllByRole('link')
      expect(links.map(link => link.textContent)).toEqual(['总览', '账号', '审计', '活动', '设置', '资源'])
      for (const link of links) {
        const symbol = link.querySelector('svg')
        expect(symbol).toHaveAttribute('fill', 'currentColor')
        expect(symbol).toHaveAttribute('aria-hidden', 'true')
      }
      expect(nav.querySelector('.lg-tab-bar-glass')).toHaveAttribute('aria-hidden', 'true')
      expect(nav.querySelectorAll('.lg-plane')).toHaveLength(1)
      expect(nav.querySelector('.lg-tab-lens')).toHaveAttribute('aria-hidden', 'true')
      expect(links[0]).toHaveAttribute('aria-current', 'page')
      const bar = links[0]!.closest<HTMLElement>('.lg-tab-bar')!
      vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 8, 360, 52))
      fireEvent.pointerMove(links[1]!, { clientX: 110, clientY: 34 })
      await waitFor(() => expect(bar.style.getPropertyValue('--light-x')).toBe('90px'))
      fireEvent.pointerLeave(bar)
      expect(bar.style.getPropertyValue('--light-x')).toBe('')
    }
    expect(screen.getByRole('button', { name: '快速跳转' })).toHaveTextContent('搜索')
    expect(screen.getByRole('button', { name: '外观设置' })).toHaveTextContent('外观')
    fireEvent.click(screen.getByRole('button', { name: '快速跳转' }))
    expect(screen.queryByText('Enter 打开')).toBeNull()
    expect(screen.getByRole('textbox', { name: '搜索功能' })).toHaveFocus()
  })

  it('场景-008-68a：手机底栏只给玻璃底层着色，不在组件库的前景轮廓上覆盖遮罩', () => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(readFileSync('web/src/styles/glass.css', 'utf8'))
    const mobile = Array.from(sheet.cssRules).filter((rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && rule.selectorText.includes('.mobile-nav'))
    expect(mobile.some(rule => rule.style.getPropertyValue('--lg-tint'))).toBe(true)
    for (const { selectorText, style } of mobile) {
      expect(selectorText).not.toMatch(/\.module-bar[^,]*::before/)
      if (!style.getPropertyValue('backdrop-filter')) continue
      expect(Number(style.getPropertyValue('z-index'))).toBeLessThan(0)
      expect(style.getPropertyValue('pointer-events')).toBe('none')
    }
  })

  it.each(['主导航', '移动端导航'])('场景-008-70、71：%s 拖动只预览，取消不切页，释放只触发一次跳转', (name) => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
      <MemoryRouter basename="/ops" initialEntries={['/ops/']}>
        <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
      </MemoryRouter>
    </AppearanceProvider>)
    const nav = screen.getByRole('navigation', { name })
    const links = within(nav).getAllByRole('link')
    expect(links).toHaveLength(6)
    expect(links[3]).toHaveAttribute('href', '/ops/activity')
    // 模拟六个 80px 宽的标签，jsdom 本身没有布局和指针捕获。
    const bar = links[0]!.closest<HTMLElement>('.lg-tab-bar')!
    bar.style.padding = '4px 8.5px'
    Object.defineProperty(bar, 'clientWidth', { value: 497 })
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 497, 62))
    bar.setPointerCapture = vi.fn()
    bar.hasPointerCapture = () => true
    bar.releasePointerCapture = vi.fn()
    const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 44, clientY: 24 }
    const drag = () => {
      fireEvent.pointerDown(links[0]!, pointer)
      expect(bar).toHaveAttribute('data-lifted')
      fireEvent.pointerMove(bar, { ...pointer, clientX: 284 })
      expect(links[0]).toHaveAttribute('aria-current', 'page')
      expect(screen.getByLabelText('当前路径')).toHaveTextContent(/^\/$/)
    }
    drag()
    fireEvent.pointerCancel(bar, pointer)
    expect(bar).not.toHaveAttribute('data-lifted')
    expect(links[0]).toHaveAttribute('aria-current', 'page')
    const clicked = vi.fn()
    nav.addEventListener('click', clicked)
    drag()
    fireEvent.pointerUp(bar, { ...pointer, clientX: 284 })
    expect(clicked).toHaveBeenCalledOnce()
    expect(links[3]).toHaveAttribute('aria-current', 'page')
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
    expect(bar).not.toHaveAttribute('data-lifted')
  })

  it('场景-008-52：同名账号可按邮箱快速定位，清除后恢复列表', () => {
    const dashboard = dashboardFixture()
    dashboard.accounts[1]!.label = dashboard.accounts[0]!.label
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
      <MemoryRouter>
        <AppShell user={user} accounts={dashboard.accounts} onLogout={vi.fn()}>
          <CurrentPath /><AccountsPage dashboard={dashboard} />
        </AppShell>
      </MemoryRouter>
    </AppearanceProvider>)
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const search = screen.getByRole('textbox', { name: '搜索功能' })
    fireEvent.change(search, { target: { value: 'OPS-2@' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/accounts')
    expect(screen.getByText('ops-2@example.com')).toBeInTheDocument()
    expect(screen.queryByText('ops-1@example.com')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '清除账号定位' }))
    expect(screen.getByText('ops-1@example.com')).toBeInTheDocument()
  })

  it('场景-008-60：带末尾斜杠的设置地址和快速跳转都保留当前草稿', () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
      <MemoryRouter initialEntries={['/settings/']}>
        <AppShell user={user} onLogout={vi.fn()}><input aria-label="配置草稿" /></AppShell>
      </MemoryRouter>
    </AppearanceProvider>)
    const current = screen.getByRole('link', { name: '系统设置' })
    expect(current).toHaveAttribute('aria-current', 'page')
    fireEvent.change(screen.getByLabelText('配置草稿'), { target: { value: 'edited' } })
    fireEvent.click(current)
    expect(screen.getByLabelText('配置草稿')).toHaveValue('edited')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const search = screen.getByRole('textbox', { name: '搜索功能' })
    fireEvent.change(search, { target: { value: '系统设置' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.getByLabelText('配置草稿')).toHaveValue('edited')
  })

  it('switches to adjacent menu items with horizontal touch gestures', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter initialEntries={['/activity']}>
          <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const workspace = document.querySelector<HTMLElement>('.workspace')!
    const mobile = screen.getByRole('navigation', { name: '移动端导航' })
    expect(within(mobile).getByRole('link', { name: '资源' })).toHaveAttribute('href', '/resources')
    fireEvent.touchStart(workspace, { touches: [touch(1, 300, 280)] })
    fireEvent.touchMove(workspace, { touches: [touch(1, 210, 286)] })
    expect(document.querySelector('.workspace__inner')).toHaveClass('workspace__inner--dragging')
    expect((document.querySelector('.workspace__inner') as HTMLElement).style.getPropertyValue('--page-drag-x')).toBe('-90px')
    expect(mobile.querySelector('.lg-tab-bar')).toHaveAttribute('data-lifted')
    expect(within(mobile).getByRole('link', { name: '活动' })).toHaveAttribute('data-preview')
    fireEvent.touchEnd(workspace, { changedTouches: [touch(1, 210, 286)], touches: [] })
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/settings')
    expect(within(screen.getByRole('navigation', { name: '移动端导航' })).getByRole('link', { name: '设置' })).toHaveAttribute('aria-current', 'page')
    expect(document.querySelector('.workspace__inner')).toHaveClass('workspace__inner--enter-next')
    expect(document.querySelector('.workspace__inner')).toHaveStyle({ '--page-enter-offset': '300px' })

    fireEvent.touchStart(workspace, { touches: [touch(2, 100, 280)] })
    fireEvent.touchMove(workspace, { touches: [touch(2, 190, 284)] })
    fireEvent.touchEnd(workspace, { changedTouches: [touch(2, 190, 284)], touches: [] })
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
    expect(within(screen.getByRole('navigation', { name: '移动端导航' })).getByRole('link', { name: '活动' })).toHaveAttribute('aria-current', 'page')
    expect(document.querySelector('.workspace__inner')).toHaveClass('workspace__inner--enter-previous')
    expect(document.querySelector('.workspace__inner')).toHaveStyle({ '--page-enter-offset': '-300px' })
  })

  it('场景-008-87：从设置向资源横滑半屏，取消后镜片复位，页面不切换', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'dark', style: 'plain' }}>
        <MemoryRouter initialEntries={['/settings']}>
          <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )
    const workspace = screen.getByRole('main')
    const nav = screen.getByRole('navigation', { name: '移动端导航' })
    fireEvent.touchStart(workspace, { touches: [touch(1, 300, 280)] })
    fireEvent.touchMove(workspace, { touches: [touch(1, 105, 282)] })
    expect(nav.querySelector('.lg-tab-bar')).toHaveAttribute('data-lifted')
    expect(within(nav).getByRole('link', { name: '资源' })).toHaveAttribute('data-preview')
    fireEvent.touchCancel(workspace)
    expect(nav.querySelector('.lg-tab-bar')).not.toHaveAttribute('data-lifted')
    expect(nav.querySelector('[data-preview]')).toBeNull()
    expect(within(nav).getByRole('link', { name: '设置' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/settings')
  })

  it('ignores vertical, edge and form-control gestures', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter initialEntries={['/activity']}>
          <AppShell user={user} onLogout={vi.fn()}><input aria-label="页面输入" /><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const workspace = document.querySelector<HTMLElement>('.workspace')!
    fireEvent.touchStart(workspace, { touches: [touch(1, 260, 200)] })
    fireEvent.touchMove(workspace, { touches: [touch(1, 230, 300)] })
    fireEvent.touchEnd(workspace, { changedTouches: [touch(1, 170, 310)], touches: [] })

    fireEvent.touchStart(workspace, { touches: [touch(2, 12, 200)] })
    fireEvent.touchEnd(workspace, { changedTouches: [touch(2, 120, 202)], touches: [] })

    const input = screen.getByRole('textbox', { name: '页面输入' })
    fireEvent.touchStart(input, { touches: [touch(3, 280, 200)] })
    fireEvent.touchEnd(input, { changedTouches: [touch(3, 170, 202)], touches: [] })

    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
  })

  it('场景-008-68b：拖动开关和分段条不会带动正文或切页，双指缩放取消正文横滑', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'plain' }}>
        <MemoryRouter initialEntries={['/activity']}>
          <AppShell user={user} onLogout={vi.fn()}>
            <GlassSwitch checked onCheckedChange={vi.fn()} aria-label="自动执行" />
            <GlassSegmentedControl items={['日', '周'].map(label => ({ label, value: label }))} value="日" onChange={vi.fn()} />
            <CurrentPath />
          </AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )
    const workspace = screen.getByRole('main')
    const inner = workspace.querySelector('.workspace__inner')
    for (const target of [screen.getByRole('switch'), screen.getByText('日'), workspace]) {
      const start = touch(1, 280, 200)
      const end = touch(1, 140, 246)
      fireEvent.touchStart(target, { touches: [start] })
      fireEvent.touchMove(target, { touches: [end] })
      if (target === workspace) {
        expect(inner).toHaveClass('workspace__inner--dragging')
        fireEvent.touchStart(target, { touches: [end, touch(2, 310, 290)] })
      }
      expect(inner).not.toHaveClass('workspace__inner--dragging')
      fireEvent.touchEnd(target, { changedTouches: [end], touches: [] })
      expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
    }
  })

  it('switches modules when the swipe begins on a full-card button surface', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter initialEntries={['/activity']}>
          <AppShell user={user} onLogout={vi.fn()}><button type="button">整卡操作层</button><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const button = screen.getByRole('button', { name: '整卡操作层' })
    fireEvent.touchStart(button, { touches: [touch(4, 280, 220)] })
    fireEvent.touchMove(button, { touches: [touch(4, 170, 224)] })
    fireEvent.touchEnd(button, { changedTouches: [touch(4, 170, 224)], touches: [] })

    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/settings')
  })

  it('snaps the page back when the drag does not reach the switch threshold', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter initialEntries={['/activity']}>
          <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const workspace = document.querySelector<HTMLElement>('.workspace')!
    fireEvent.touchStart(workspace, { touches: [touch(5, 250, 240)] })
    fireEvent.touchMove(workspace, { touches: [touch(5, 210, 242)] })
    fireEvent.touchEnd(workspace, { changedTouches: [touch(5, 210, 242)], touches: [] })

    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
    expect(document.querySelector('.workspace__inner')).toHaveClass('workspace__inner--snapping')
    expect((document.querySelector('.workspace__inner') as HTMLElement).style.getPropertyValue('--page-drag-x')).toBe('0px')
    expect(within(screen.getByRole('navigation', { name: '移动端导航' })).getByRole('link', { name: '活动' })).toHaveAttribute('aria-current', 'page')
  })

  it('场景-008-08：外观面板挂载到页面级弹层，关闭场景时保留明暗偏好', () => {
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter>
          <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const trigger = screen.getByRole('button', { name: '外观设置' })
    fireEvent.click(trigger)

    const dialog = screen.getByRole('dialog', { name: '外观设置' })
    expect(dialog).toBeInTheDocument()
    expect(dialog.parentElement).toBe(document.body)
    expect(dialog.querySelector(':scope > .lg-glass')).toHaveAttribute('aria-hidden', 'true')
    expect(dialog.querySelectorAll('.lg-tab-lens')).toHaveLength(1)
    const theme = document.documentElement.dataset.theme
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭场景' }))
    expect(document.querySelector('.visual-hero')).toBeNull()
    expect(document.documentElement.dataset.style).toBe('plain')
    expect(JSON.parse(localStorage.getItem('sub2api-ops-appearance-v1')!)).toEqual({ theme, style: 'plain' })
  })

  it('场景-008-08：窄屏时将主题面板限制在视口内并允许自身滚动', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 320 })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 360 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('appearance-popover')) {
        return { left: 0, top: 0, right: 296, bottom: 421, width: 296, height: 421, x: 0, y: 0, toJSON: () => ({}) }
      }
      if (this.classList.contains('appearance-trigger')) {
        return { left: 272, top: 16, right: 308, bottom: 52, width: 36, height: 36, x: 272, y: 16, toJSON: () => ({}) }
      }
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
    })
    render(
      <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
        <MemoryRouter>
          <AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell>
        </MemoryRouter>
      </AppearanceProvider>,
    )

    const trigger = screen.getByRole('button', { name: '外观设置' })
    fireEvent.click(trigger)

    expect(screen.getByRole('dialog', { name: '外观设置' })).toHaveStyle({
      top: '12px',
      left: '12px',
      maxHeight: '336px',
    })
  })

  it('场景-008-09：切换深色后保存外观，并支持 Escape 关闭', () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}><MemoryRouter><AppShell user={user} onLogout={vi.fn()}><PageHeading title="账号与分组" /></AppShell></MemoryRouter></AppearanceProvider>)
    fireEvent.click(screen.getByRole('button', { name: '外观设置' }))
    fireEvent.click(screen.getByRole('button', { name: '深色' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('sub2api-ops-appearance-v1') ?? '{}')).toEqual({ theme: 'dark', style: 'orbital' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '外观设置' })).not.toBeInTheDocument()
  })
  it('场景-008-04：横向表格的拖动不切换路由', () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}><MemoryRouter initialEntries={['/activity']}><AppShell user={user} onLogout={vi.fn()}><div data-no-swipe data-testid="table-scroll">横向列表</div><CurrentPath /></AppShell></MemoryRouter></AppearanceProvider>)
    const list = screen.getByTestId('table-scroll')
    fireEvent.touchStart(list, { touches: [touch(8, 280, 220)] })
    fireEvent.touchMove(list, { touches: [touch(8, 170, 224)] })
    fireEvent.touchEnd(list, { changedTouches: [touch(8, 170, 224)], touches: [] })
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
  })

  it('场景-008-01：通过快捷键检索功能并跳转到所选页面', () => {
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}><MemoryRouter><AppShell user={user} onLogout={vi.fn()}><CurrentPath /></AppShell></MemoryRouter></AppearanceProvider>)
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const search = screen.getByRole('textbox', { name: '搜索功能' })
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: '活动' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/activity')
  })

  it('场景-008-64：悬浮工具栏标记活动页面，账户菜单展示身份和退出入口', () => {
    const logout = vi.fn()
    render(<AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}><MemoryRouter><AppShell user={user} onLogout={logout}><CurrentPath /></AppShell></MemoryRouter></AppearanceProvider>)
    const toolbar = within(screen.getByRole('navigation', { name: '主导航' }))
    expect(toolbar.getAllByRole('link')).toHaveLength(6)
    const resources = toolbar.getByRole('link', { name: '资源监控' })
    fireEvent.click(resources)
    expect(resources).toHaveAttribute('aria-current', 'page')
    expect(screen.getByLabelText('当前路径')).toHaveTextContent('/resources')
    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
    expect(screen.getByRole('dialog', { name: '当前账户' })).toHaveTextContent(user.email)
    fireEvent.click(screen.getByRole('button', { name: '退出当前账号' }))
    expect(logout).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('场景-008-09：九套皮肤都可选择，场景与偏好同步更新', async () => {
    render(<AppearanceProvider initialPreference={{ theme: 'dark', style: 'orbital' }}><MemoryRouter><AppShell user={user} onLogout={vi.fn()}><PageHeading title="运维总览" /></AppShell></MemoryRouter></AppearanceProvider>)
    fireEvent.click(screen.getByRole('button', { name: '外观设置' }))
    for (const [name, style] of [['日蚀', 'orbital'], ['流光', 'quantum'], ['极光', 'aurora'], ['鲲鹏化翼', 'kunpeng'], ['夸父逐日', 'kuafu'], ['鹊桥相会', 'qixi'], ['奔月', 'moon'], ['星河爆炸', 'galaxy'], ['星云潮生', 'nebula']]) {
      fireEvent.click(screen.getByRole('button', { name: `选择${name}皮肤` }))
      expect(document.documentElement.dataset.style).toBe(style)
      await waitFor(() => expect(document.querySelector('.visual-hero')).toHaveAttribute('data-scene', style))
      expect(JSON.parse(localStorage.getItem('sub2api-ops-appearance-v1')!)).toEqual({ theme: 'dark', style })
    }
    expect(document.querySelectorAll('.visual-hero')).toHaveLength(1)
    const toggle = vi.fn()
    window.addEventListener(SCENE_TOGGLE_EVENT, toggle)
    const nebula = screen.getByRole('button', { name: '选择星云潮生皮肤' })
    fireEvent.click(nebula)
    fireEvent.click(nebula)
    window.removeEventListener(SCENE_TOGGLE_EVENT, toggle)
    expect(toggle).toHaveBeenCalledTimes(2)
  })

})
