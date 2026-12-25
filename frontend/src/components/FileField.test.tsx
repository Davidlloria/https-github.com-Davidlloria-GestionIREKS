import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { FileField } from './FileField'

afterEach(cleanup)

it('shows, replaces and clears a file without submitting the form', () => {
  const submit = vi.fn()
  function Form() {
    const [file, set] = useState<File>()
    return (
      <form onSubmit={submit}>
        <FileField
          label="Datos"
          accept=".xlsx"
          name={file?.name}
          onChange={(e) => set(e.target.files?.[0])}
          onClear={() => set(undefined)}
        />
      </form>
    )
  }
  render(<Form />)
  const input = screen.getByLabelText('Datos')
  const open = vi.spyOn(input, 'click')
  fireEvent.click(screen.getByRole('button', { name: 'Examinar' }))
  expect(open).toHaveBeenCalledOnce()
  for (const name of ['uno.xlsx', 'dos.xlsx']) {
    fireEvent.change(input, { target: { files: [new File(['a'], name)] } })
    expect(screen.getByTitle(name)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cambiar' })).toBeEnabled()
  }
  fireEvent.click(screen.getByLabelText('Quitar Datos'))
  expect(screen.getByText('Sin archivo seleccionado')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Examinar' })).toHaveFocus()
  expect(submit).not.toHaveBeenCalled()
})

it('keeps the format, multiple selection and disabled state', () => {
  render(<FileField label="Fotos" accept=".png,.jpg" multiple disabled onChange={vi.fn()} />)
  const input = screen.getByLabelText('Fotos')
  expect(input).toHaveAttribute('multiple')
  expect(input).toHaveAttribute('accept', '.png,.jpg')
  expect(input).toBeDisabled()
  expect(screen.getByRole('button')).toBeDisabled()
})
