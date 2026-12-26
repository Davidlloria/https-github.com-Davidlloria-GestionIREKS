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
  LogIn,
  LogOut,
  Keyboard,
  ArrowLeft,
  Copy,
  KeyRound,
  FileUp,
  FileText,
  List,
  Brain,
  Maximize2,
  Printer,
  Network,
  CalendarDays,
  Fingerprint,
  TriangleAlert,
  ArrowRightLeft,
  Mail,
  ArrowLeftRight,
  Paperclip,
  ArrowDownUp,
  Scale,
  Wrench,
  Columns2,
  MessageCircle,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'

const actions = {
  signin: LogIn,
  logout: LogOut,
  keyboard: Keyboard,
  back: ArrowLeft,
  copy: Copy,
  key: KeyRound,
  import: FileUp,
  pdf: FileText,
  list: List,
  analysis: Brain,
  expand: Maximize2,
  print: Printer,
  csv: FileSpreadsheet,
  classification: Network,
  calendar: CalendarDays,
  id: Fingerprint,
  alert: TriangleAlert,
  move: ArrowRightLeft,
  mail: Mail,
  assign: ArrowLeftRight,
  attach: Paperclip,
  sort: ArrowDownUp,
  chart: ChartColumn,
  unit: Scale,
  tools: Wrench,
  compare: Columns2,
  chat: MessageCircle,
  users: Users,
  zoomin: ZoomIn,
  zoomout: ZoomOut,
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
      data-ui-action={action}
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

/** Keep the native type, event handlers and content of existing forms and menus. */
export function ActionButton({
  action,
  customIcon,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  action: keyof typeof actions
  customIcon?: boolean
}) {
  const Icon = actions[action]
  return (
    <button {...props} data-ui-action={action}>
      {!customIcon && <Icon aria-hidden="true" />}
      {children}
    </button>
  )
}
