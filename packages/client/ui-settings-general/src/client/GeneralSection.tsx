/** The General section: one column rendering feature-owned item contributions. */
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { AccountRow } from './AccountRow.tsx'
import css from './GeneralSection.module.css'

/** Full component props: section owner share plus item render share plus locale. */
export type GeneralSectionComponentProps =
  PropsRuntime<'settings.section'> & PropsRenderSlots<'settings.general.item'> & PropsLocale<'settings'>

/**
 * Render the General section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function GeneralSection(props: GeneralSectionComponentProps) {
  return (
    <div className={css.section}>
      <AccountRow {...props} />
      {props.renderSlot('settings.general.item', {})}
    </div>
  )
}
