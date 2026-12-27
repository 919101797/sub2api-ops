import { expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import meta, { Library, Liquid, Frosted } from '../stories/Overview.stories'

it.each([Library, Liquid, Frosted])('不同材质均展示表单和导航 ($name)', story => {
  const html = renderToString(<meta.component {...story.args} />)
  for (const label of ['今天', '筛选账号', '自动刷新', '预览']) expect(html).toContain(label)
})
