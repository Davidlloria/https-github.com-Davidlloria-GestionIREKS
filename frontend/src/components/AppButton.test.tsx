import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActionButton, AppButton } from './AppButton'

describe('AppButton', () => {
  it('renders the label and icon', () => {
    render(
      <AppButton variant="primary" icon="+">
        Nuevo
      </AppButton>,
    )

    expect(screen.getByRole('button', { name: 'Nuevo' })).toBeInTheDocument()
    expect(screen.getByText('+')).toBeInTheDocument()
  })

  it('does not trigger clicks when disabled', () => {
    const handleClick = vi.fn()

    render(
      <AppButton disabled onClick={handleClick}>
        Guardar
      </AppButton>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(handleClick).not.toHaveBeenCalled()
  })
})

it('conserva el envío nativo, los iconos específicos y el estado desactivado', () => {
  const submit = vi.fn((event) => event.preventDefault())
  render(
    <form onSubmit={submit}>
      <ActionButton action="save">Guardar</ActionButton>
      <ActionButton action="close" type="button" customIcon><svg aria-hidden="true" />Cerrar</ActionButton>
      <ActionButton action="delete" disabled>Eliminar</ActionButton>
    </form>,
  )
  const cancel = screen.getByRole('button', { name: 'Cerrar' })
  expect(cancel.querySelectorAll('svg')).toHaveLength(1)
  fireEvent.click(cancel)
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
  expect(submit).not.toHaveBeenCalled()
  const save = screen.getByRole('button', { name: 'Guardar' })
  expect(save.querySelector('svg')).toBeInTheDocument()
  expect(save).toHaveAttribute('data-ui-action', 'save')
  fireEvent.click(save)
  expect(submit).toHaveBeenCalledTimes(1)
})
