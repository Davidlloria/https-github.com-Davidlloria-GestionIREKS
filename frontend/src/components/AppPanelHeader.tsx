import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

type Props = {
  title: string
  icon: LucideIcon
  detail?: boolean
  children?: ReactNode
}

export function AppPanelHeader({ title, icon: Icon, detail, children }: Props) {
  const Heading = detail ? 'h3' : 'h2'
  return (
    <div className="ui-head" data-tone={detail ? 'detail' : 'list'}>
      <Icon aria-hidden="true" />
      <Heading>{title}</Heading>
      <small>
        {detail ? 'Solo lectura ' : ''}
        {children}
      </small>
    </div>
  )
}
