'use client';

import { useState } from 'react';
import { anularSchema, type UserDto } from '@erp/shared';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { useCambio } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';

export interface Props67 {
  usuario: UserDto;
}

export const useCambio67 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase67');

/** Modal con el motivo de una anulación (10–500 caracteres). */
export function ModalMotivo({
  titulo,
  ocupado,
  onEnviar,
  onCerrar,
}: {
  titulo: string;
  ocupado: boolean;
  onEnviar: (motivo: string) => void;
  onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const r = anularSchema.safeParse({ motivo: motivo.trim() });
  return (
    <ModalFormulario
      titulo={titulo}
      texto="Anular"
      datos={r.data}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={(d) => onEnviar(d.motivo)}
    >
      <Area
        etiqueta="Motivo (10 a 500 caracteres)"
        valor={motivo}
        onCambio={setMotivo}
      />
    </ModalFormulario>
  );
}

/** Modal con una sola fecha. */
export function ModalFecha({
  titulo,
  etiqueta,
  texto,
  inicial,
  ocupado,
  onEnviar,
  onCerrar,
}: {
  titulo: string;
  etiqueta: string;
  texto: string;
  inicial: string;
  ocupado: boolean;
  onEnviar: (fecha: string) => void;
  onCerrar: () => void;
}) {
  const [fecha, setFecha] = useState(inicial);
  return (
    <ModalFormulario
      titulo={titulo}
      texto={texto}
      datos={/^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : null}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={onEnviar}
    >
      <Campo
        etiqueta={etiqueta}
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}
