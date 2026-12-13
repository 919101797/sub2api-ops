import { GlassLayer } from '@liquid-glass/react'
import { useState, type ReactNode } from 'react'
import { SelectionRail } from './SelectionRail'

const sections = [
  ['quota', '账号额度'],
  ['jobs', '同步任务'],
  ['events', '最近动态'],
  ['links', '家宽链路'],
] as const

type Section = (typeof sections)[number][0]

type OverviewPanes = Record<Section, ReactNode> & { tools: ReactNode; feedback: ReactNode }

export function OverviewWindow({ tools, feedback, ...panes }: OverviewPanes) {
  const [current, setCurrent] = useState<Section>('quota')
  const [visited, setVisited] = useState<Section[]>(['quota'])
  const select = (id: Section) => {
    if (!visited.includes(id)) setVisited([...visited, id])
    setCurrent(id)
  }
  return (
    <div className="overview-window">
      <GlassLayer edge />
      <div className="window-toolbar">
        <SelectionRail
          name="总览内容"
          panelPrefix="overview"
          className="window-tabs"
          value={current}
          items={sections.map(([value, label]) => ({ value, label }))}
          onChange={select}
        />
        <div className="window-tools">{tools}</div>
      </div>
      {feedback}
      {sections.map(([id]) => (
        <div
          key={id}
          id={'overview-panel-' + id}
          role="tabpanel"
          aria-labelledby={'overview-tab-' + id}
          hidden={current !== id}
        >
          {visited.includes(id) && panes[id]}
        </div>
      ))}
    </div>
  )
}
