import { afterEach, beforeEach, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import preview from '../.storybook/preview.js'
import { composeStories, setProjectAnnotations } from '@storybook/react-vite'
import * as forms from '../stories/Forms.stories.js'
import * as feedback from '../stories/Feedback.stories.js'
import * as data from '../stories/Data.stories.js'
import * as navigation from '../stories/Navigation.stories.js'
setProjectAnnotations(preview)
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const { Search, Fields, Playback, Choices, DatePicker } = composeStories(forms)
const { Dialog, Toast, Menu } = composeStories(feedback)
const { Table, Pagination, Tree } = composeStories(data)
const { Segments } = composeStories(navigation)
for (const story of [Segments, Search, Fields, Playback, Choices, DatePicker, Dialog, Toast, Menu, Tree, Table, Pagination]) {
  it(story.storyName, async () => {
    await story.run()
  })
}
