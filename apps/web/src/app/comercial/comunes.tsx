'use client';

import { useState } from 'react';
import { motivoSchema, type UserDto } from '@erp/shared';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { useCambio } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';

export interface Props68 {
  usuario: UserDto;
}

export const useCambio68 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase68');

/** Modal con un motivo de 10 a 500 caracteres. */
export function ModalMotivo68({
  titulo,
  texto,
  ocupado,
  onEnviar,
  onCerrar,
  children,
  valido = true,
}: {
  titulo: string;
  texto: string;
  ocupado: boolean;
  onEnviar: (motivo: string) => void;
  onCerrar: () => void;
  children?: React.ReactNode;
  /** Los campos añadidos en children también deben valer. */
  valido?: boolean;
}) {
  const [motivo, setMotivo] = useState('');
  const r = motivoSchema.safeParse({ motivo: motivo.trim() });
  return (
    <ModalFormulario
      titulo={titulo}
      texto={texto}
      datos={valido ? r.data : null}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={(d) => onEnviar(d.motivo)}
    >
      <Area
        etiqueta="Motivo (10 a 500 caracteres)"
        valor={motivo}
        onCambio={setMotivo}
      />
      {children}
    </ModalFormulario>
  );
}
