import { addons } from 'storybook/manager-api'
addons.setConfig({
  layoutCustomisations: {
    showPanel: (state, visible) => (state.storyId === 'overview--library' ? false : visible),
  },
})
