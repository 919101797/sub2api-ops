import { useMemo, type ReactElement, type ReactNode, type ComponentProps } from 'react'
import { Button } from 'react-aria-components/Button'
import { Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components/Menu'
import { TooltipTrigger, Tooltip, Focusable } from 'react-aria-components/Tooltip'
import { Tree, TreeItem, TreeItemContent } from 'react-aria-components/Tree'
import { GlassLayer, GlassSurface, type GlassProps } from './surface.js'

export type GlassMenuItem = {
  id: string
  label: string
  disabled?: boolean
  destructive?: boolean
  icon?: ReactNode
}
export function GlassMenu({
  label,
  items,
  onAction,
  material,
  disabled = false,
  className = '',
}: GlassProps & {
  label: string
  items: readonly GlassMenuItem[]
  onAction: (id: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <MenuTrigger>
      <Button className={'lg-button lg-menu-trigger ' + className} isDisabled={disabled}>
        <GlassLayer material={material} />
        {label}
        <span className="lg-chevron" aria-hidden="true" />
      </Button>
      <Popover className="lg-popup" placement="bottom start" offset={6}>
        <GlassLayer material={material} />
        <Menu aria-label={label} className="lg-menu" onAction={(key) => onAction(String(key))}>
          {items.map((item) => (
            <MenuItem
              className="lg-menu-item"
              key={item.id}
              id={item.id}
              isDisabled={item.disabled}
              data-destructive={item.destructive || undefined}
              textValue={item.label}
            >
              {item.icon && <span aria-hidden="true">{item.icon}</span>}
              {item.label}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  )
}

export function GlassTooltip({
  children,
  content,
  delay = 420,
  material,
}: GlassProps & { children: ComponentProps<typeof Focusable>['children']; content: ReactNode; delay?: number }) {
  return (
    <TooltipTrigger delay={delay}>
      <Focusable>{children}</Focusable>
      <Tooltip className="lg-popup lg-tooltip">
        <GlassLayer material={material} />
        {content}
      </Tooltip>
    </TooltipTrigger>
  )
}

export type GlassTreeNode = {
  id: string
  label: string
  icon?: ReactNode
  disabled?: boolean
  children?: readonly GlassTreeNode[]
}
function branch(node: GlassTreeNode): ReactElement {
  return (
    <TreeItem id={node.id} key={node.id} textValue={node.label} className="lg-branch" isDisabled={node.disabled}>
      <TreeItemContent>
        {({ hasChildItems }) => (
          <>
            {hasChildItems ? (
              <Button slot="chevron" className="lg-twisty">
                <span className="lg-chevron" aria-hidden="true" />
              </Button>
            ) : (
              <span className="lg-leaf" />
            )}
            {node.icon && <span aria-hidden="true">{node.icon}</span>}
            <span>{node.label}</span>
          </>
        )}
      </TreeItemContent>
      {node.children?.map(branch)}
    </TreeItem>
  )
}
export function GlassTree({
  'aria-label': label,
  items,
  value,
  onChange,
  defaultExpanded = [],
  material,
  empty = '暂无数据',
  className = '',
}: GlassProps & {
  'aria-label': string
  items: readonly GlassTreeNode[]
  value?: string | null
  onChange?: (id: string) => void
  defaultExpanded?: readonly string[]
  empty?: ReactNode
  className?: string
}) {
  const branches = useMemo(() => items.map(branch), [items])
  return (
    <GlassSurface edge material={material} className={'lg-data lg-tree ' + className}>
      <Tree
        aria-label={label}
        selectionMode="single"
        selectionBehavior="replace"
        disallowEmptySelection
        selectedKeys={value === undefined ? undefined : value === null ? [] : [value]}
        defaultExpandedKeys={defaultExpanded}
        onSelectionChange={(keys) => {
          if (keys !== 'all' && keys.size) onChange?.(String([...keys][0]))
        }}
        renderEmptyState={() => empty}
      >
        {branches}
      </Tree>
    </GlassSurface>
  )
}
