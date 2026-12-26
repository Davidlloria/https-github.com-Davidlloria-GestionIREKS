import { useId, useRef, type ChangeEventHandler } from 'react'
import { FileText, FolderOpen, X } from 'lucide-react'

type Props = {
  label: string
  accept: string
  disabled?: boolean
  required?: boolean
  multiple?: boolean
  name?: string
  caption?: string
  placeholder?: string
  onChange: ChangeEventHandler<HTMLInputElement>
  onClear?: () => void
}

export function FileField({ label, caption = label, name, placeholder, onClear, disabled, ...input }: Props) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  const browse = useRef<HTMLButtonElement>(null)
  const action = name && onClear ? 'Cambiar' : 'Examinar'
  return (
    <div className="ui-file">
      <span id={id} className="ui-file-caption">
        {caption}
      </span>
      <div className="ui-file-row">
        <input {...input} hidden type="file" aria-label={label} disabled={disabled} ref={ref} />
        <FileText aria-hidden="true" />
        <span className="ui-file-name" title={name} aria-live="polite">
          {name || placeholder || 'Sin archivo seleccionado'}
        </span>
        {name && onClear && (
          <button data-ui-action="close"
            type="button"
            disabled={disabled}
            aria-label={'Quitar ' + label}
            title="Quitar selección"
            onClick={() => {
              if (ref.current) ref.current.value = ''
              onClear()
              browse.current?.focus()
            }}
          >
            <X aria-hidden="true" />
          </button>
        )}
        <button data-ui-action="open"
          type="button"
          ref={browse}
          disabled={disabled}
          className="ui-file-browse"
          aria-label={action}
          aria-describedby={id}
          title={action + ' · ' + label}
          onClick={() => ref.current?.click()}
        >
          <FolderOpen aria-hidden="true" />
          <span>{action}</span>
        </button>
      </div>
    </div>
  )
}
