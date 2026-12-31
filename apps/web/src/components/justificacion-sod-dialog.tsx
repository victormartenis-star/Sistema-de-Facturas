'use client';

import { ReasonDialog } from './reason-dialog';

/**
 * Pide la justificación cuando la API responde `SOD_JUSTIFICATION_REQUIRED`:
 * quien aprobó alguna factura del pago es también quien la paga.
 */
export function JustificacionSodDialog(props: {
  open: boolean;
  loading: boolean;
  onConfirm: (justificacion: string) => void;
  onCancel: () => void;
}) {
  return (
    <ReasonDialog
      {...props}
      title="Justifica este pago"
      description="Aprobaste alguna factura de este pago y la política de segregación de funciones exige justificar que también la pagues. El motivo queda en la auditoría."
      confirmLabel="Pagar"
    />
  );
}
