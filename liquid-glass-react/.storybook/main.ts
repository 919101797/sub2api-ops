import type { StorybookConfig } from '@storybook/react-vite'
const config: StorybookConfig = {
  storySorts: [{ order: ['组件总览', '导航与材质', '表单', '浮层与反馈', '数据', '性能'] }],
  features: { sidebarOnboardingChecklist: false, menuOnboardingChecklist: false },
  framework: '@storybook/react-vite',
  stories: ['../stories/**/*.stories.tsx'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  typescript: { reactDocgen: false },
  core: { disableTelemetry: true, allowedHosts: ['127.0.0.1', 'localhost'] },
}
export default config
