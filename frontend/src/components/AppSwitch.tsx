type Props = {
  label: string
  checked: boolean
  onChange: () => void
  onText: string
  offText: string
  disabled?: boolean
}

export function AppSwitch({ label, checked, onChange, onText, offText, disabled }: Props) {
  return (
    <button
      className="ui-switch"
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={onChange}
      disabled={disabled}
    >
      {checked ? onText : offText}
      <span aria-hidden="true" />
    </button>
  )
}
