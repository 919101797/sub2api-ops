import type { Preview } from '@storybook/react-vite'
import { GlassProvider } from '../src/index.js'
import '@fontsource-variable/manrope'
import '../style.css'
import '../stories/story.css'

export default {
  globalTypes: {
    glassTheme: {
      description: '外观',
      toolbar: {
        icon: 'contrast',
        dynamicTitle: true,
        items: [
          { value: 'dark', title: '深色' },
          { value: 'light', title: '浅色' },
        ],
      },
    },
  },
  initialGlobals: { glassTheme: 'dark' },
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
    docs: { toc: true },
  },
  decorators: [
    (Story, { globals, viewMode }) => {
      const theme = globals.glassTheme === 'light' ? 'light' : 'dark'
      return (
        <GlassProvider theme={theme}>
          <main className="gl-demo" data-view={viewMode} data-mode={theme}>
            <div className="gl-example">
              <Story />
            </div>
          </main>
        </GlassProvider>
      )
    },
  ],
} satisfies Preview
