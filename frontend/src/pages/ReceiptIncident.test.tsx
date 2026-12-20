import { fireEvent, render, screen } from '@testing-library/react'
import { it, vi, expect } from 'vitest'
import { ReceiptIncident } from './ReceiptIncident'
import type { Receipt } from './orderLedger'

it.each(['foto.png', 'justificante.pdf'])('abre y quita %s sin guardar', (name) => {
  const run = vi.fn()
  const revoke = vi.fn()
  class TestURL extends URL {
    static createObjectURL = () => 'blob:preview'
    static revokeObjectURL = revoke
  }
  vi.stubGlobal('URL', TestURL)
  // jsdom does not implement native modal dialogs.
  const proto = HTMLDialogElement.prototype
  const original = { showModal: proto.showModal, close: proto.close }
  proto.showModal = function () { this.setAttribute('open', '') }
  proto.close = function () { this.removeAttribute('open') }
  try {
    const { container } = render(
      <ReceiptIncident shortage={name.endsWith('pdf')} busy={false} msg="" run={run} onCreated={vi.fn()}
        close={vi.fn()} products={{}} rows={[{ item_id: 'x', articulo_cantidad: 2 } as Receipt]} />,
    )
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['test'], name)] } })
    fireEvent.click(screen.getByText(name))
    const modal = screen.getByRole('dialog', { name: 'Vista previa del adjunto' })
    expect(modal.querySelector(name.endsWith('pdf') ? 'iframe' : 'img')?.getAttribute('src')).toBe('blob:preview')
    fireEvent.click(screen.getByText('Cerrar'))
    expect(revoke).toHaveBeenCalledWith('blob:preview')
    fireEvent.click(screen.getByLabelText('Quitar ' + name))
    expect(screen.queryByText(name)).toBeNull()
    expect(run).not.toHaveBeenCalled()
  } finally {
    Object.assign(proto, original)
    vi.unstubAllGlobals()
  }
})
