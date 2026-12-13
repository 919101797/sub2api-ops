import { parseDate, type CalendarDate } from '@internationalized/date'
import {
  DatePicker,
  DateInput,
  DateSegment,
  Group,
  Label,
  Calendar,
  CalendarGrid,
  CalendarCell,
  Button,
  Popover,
} from 'react-aria-components/DatePicker'
import { Dialog, Heading } from 'react-aria-components/Dialog'
import { I18nProvider } from 'react-aria-components/I18nProvider'
import { GlassLayer, type GlassProps } from './surface.js'

type DateProps = GlassProps & {
  label: string
  value: string | null
  onChange: (value: string | null) => void
  min?: string
  max?: string
  locale?: string
  name?: string
  required?: boolean
  disabled?: boolean
  className?: string
  clearLabel?: string
}
export function GlassDatePicker({
  label,
  value,
  onChange,
  min,
  max,
  locale = 'zh-CN',
  disabled,
  required,
  name,
  material,
  className = '',
  clearLabel = '清除日期',
}: DateProps) {
  const from = min ? parseDate(min) : undefined,
    to = max ? parseDate(max) : undefined
  function choose(next: CalendarDate | null) {
    if (!next) {
      if (!required) onChange(null)
      return
    }
    if ((from && next.compare(from) < 0) || (to && next.compare(to) > 0)) return
    onChange(next.toString())
  }
  return (
    <I18nProvider locale={locale}>
      <DatePicker<CalendarDate>
        granularity="day"
        className={'lg-date ' + className}
        name={name}
        isDisabled={disabled}
        isRequired={required}
        value={value ? parseDate(value) : null}
        minValue={from}
        maxValue={to}
        onChange={choose}
      >
        <Label>{label}</Label>
        <Group className="lg-date-field">
          <GlassLayer material={material} />
          <DateInput className="lg-date-input">
            {(segment) => <DateSegment segment={segment} className="lg-segment" />}
          </DateInput>
          {!required && value && (
            <button
              type="button"
              className="lg-clear"
              aria-label={clearLabel}
              disabled={disabled}
              onClick={() => choose(null)}
            >
              ×
            </button>
          )}
          <Button className="lg-calendar-trigger">
            <span aria-hidden="true" />
          </Button>
        </Group>
        <Popover className="lg-popup lg-date-popup" offset={8}>
          <GlassLayer material={material} />
          <Dialog className="lg-calendar-dialog">
            <Calendar className="lg-calendar">
              <header>
                <Button slot="previous">
                  <span className="lg-chevron" aria-hidden="true" />
                </Button>
                <Heading />
                <Button slot="next">
                  <span className="lg-chevron" aria-hidden="true" />
                </Button>
              </header>
              <CalendarGrid>{(date) => <CalendarCell className="lg-day" date={date} />}</CalendarGrid>
            </Calendar>
          </Dialog>
        </Popover>
      </DatePicker>
    </I18nProvider>
  )
}
