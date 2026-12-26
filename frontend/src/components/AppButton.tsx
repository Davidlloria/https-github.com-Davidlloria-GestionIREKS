import type { ButtonHTMLAttributes, ReactNode } from 'react'
import {
  PackageOpen,
  ChartColumn,
  RefreshCw,
  SlidersHorizontal,
  Plus,
  Pencil,
  Undo2,
  RotateCcw,
  FileSpreadsheet,
  ClipboardList,
  History,
  ClipboardCheck,
  Save,
  X,
  EyeOff,
  Trash2,
  CircleHelp,
  FolderOpen,
  Search,
} from 'lucide-react'

const actions = {
  product: PackageOpen,
  report: ChartColumn,
  refresh: RefreshCw,
  filter: SlidersHorizontal,
  create: Plus,
  edit: Pencil,
  reverse: Undo2,
  reset: RotateCcw,
  excel: FileSpreadsheet,
  count: ClipboardList,
  history: History,
  review: ClipboardCheck,
  save: Save,
  close: X,
  hide: EyeOff,
  delete: Trash2,
  help: CircleHelp,
  open: FolderOpen,
  search: Search,
}

export type AppButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'
export type AppButtonSize = 'sm' | 'md' | 'lg'

export type AppButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  action?: keyof typeof actions
  variant?: AppButtonVariant
  size?: AppButtonSize
  icon?: ReactNode
  children: ReactNode
}

export function AppButton({
  action,
  variant = 'secondary',
  size = 'md',
  icon,
  className,
  children,
  type = 'button',
  ...props
}: AppButtonProps) {
  const Icon = action && actions[action]
  const glyph = icon ?? (Icon && <Icon />)
  const label = action && typeof children === 'string' ? children : undefined
  const rootClassName = ['app-button', `app-button--${variant}`, `app-button--${size}`, className]
    .filter(Boolean)
    .join(' ')

  return (
    <button
      data-action={action}
      title={label}
      aria-label={label}
      type={type}
      className={rootClassName}
      {...props}
    >
      {glyph != null && (
        <span className="app-button__icon" aria-hidden="true">
          {glyph}
        </span>
      )}
      <span className="app-button__label">{children}</span>
    </button>
  )
}
