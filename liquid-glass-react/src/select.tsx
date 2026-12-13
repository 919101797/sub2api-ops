import Select, { components, type ControlProps, type MenuProps, type Props } from 'react-select'
import { GlassLayer, GlassProvider, useGlass, type GlassProps } from './surface.js'

function Control<Option, Multi extends boolean>(props: ControlProps<Option, Multi>) {
  return (
    <components.Control
      {...props}
      className={'lg-select-field ' + (props.className ?? '')}
      innerProps={{ ...props.innerProps, 'aria-disabled': props.isDisabled }}
    >
      <GlassLayer />
      {props.children}
    </components.Control>
  )
}
function Menu<Option, Multi extends boolean>(props: MenuProps<Option, Multi>) {
  return (
    <components.Menu {...props}>
      <GlassLayer />
      {props.children}
    </components.Menu>
  )
}
export function GlassSelect<Option, Multi extends boolean = false>({
  material,
  components: slots,
  ...props
}: Props<Option, Multi> & GlassProps) {
  const config = useGlass(material)
  return (
    <GlassProvider {...config}>
      <Select<Option, Multi>
        unstyled
        classNamePrefix="lg-select"
        menuPlacement="auto"
        menuPosition="fixed"
        maxMenuHeight={376}
        {...props}
        components={{ Control, Menu, IndicatorSeparator: null, ...slots }}
      />
    </GlassProvider>
  )
}
