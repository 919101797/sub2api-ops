import { GlassLayer, GlassSelect } from '@ops/liquid-glass-ui'
import Select, { components, type ControlProps, type MenuProps, type Props } from 'react-select'

// 搜索、多选和带业务摘要的选择器保留 react-select 的键盘与读屏语义。
function Control<Option, Multi extends boolean>(props: ControlProps<Option, Multi>) {
  const innerProps = { ...props.innerProps, 'data-glass-host': '', 'aria-disabled': props.isDisabled }
  return <components.Control {...props} innerProps={innerProps}>
    <GlassLayer swell={false} disabled={props.isDisabled} />
    {props.children}
  </components.Control>
}

function Menu<Option, Multi extends boolean>(props: MenuProps<Option, Multi>) {
  const innerProps = { ...props.innerProps, 'data-glass-host': '' }
  return <components.Menu {...props} innerProps={innerProps}>
    <GlassLayer surface="frosted" swell={false} />
    {props.children}
  </components.Menu>
}

export function OpsSelect<Option, Multi extends boolean = false>(props: Props<Option, Multi>) {
  return (
    <Select<Option, Multi> unstyled classNamePrefix="ops-select" menuPlacement="auto"
      menuPortalTarget={document.body} menuPosition="fixed" maxMenuHeight={376}
      {...props} components={{ Control, Menu, IndicatorSeparator: null, ...props.components }} />
  )
}

interface Choice<T> {
  value: T
  label: string
}

export function ChoiceMenu<T extends string | number>({
  name, className, options, value, onChange, display, placeholder,
}: {
  name: string
  className: string
  options: Choice<T>[]
  value: T | null
  onChange: (value: T) => void
  display?: string
  placeholder?: string
}) {
  if (display === undefined) {
    return <GlassSelect className={`choice-menu ${className}`} label={name}
      options={options.map(o => ({ label: o.label, value: String(o.value) }))}
      value={value === null ? null : String(value)}
      placeholder={placeholder ?? '请选择'}
      onValueChange={next => {
        const option = options.find(o => String(o.value) === next)
        if (option) onChange(option.value)
      }} />
  }
  return (
    <OpsSelect<Choice<T>>
      className={className}
      aria-label={name}
      classNames={{ menu: () => className + '-options' }}
      options={options}
      value={options.find(option => option.value === value) ?? null}
      formatOptionLabel={(option, meta) => meta.context === 'value' ? display ?? option.label : option.label}
      onChange={option => { if (option) onChange(option.value) }}
      placeholder={placeholder}
      isSearchable={false}
    />
  )
}
