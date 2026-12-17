'use client';

import { ROLES_LECTURA_ADMINISTRACION } from '@erp/shared';
import { Pagina64 } from './comunes';
import { Cuentas } from './cuentas';
import { Deposito } from './deposito';
import { Memoria } from './memoria';
import { Transicion } from './transicion';

const VISTAS = {
  cuentas: { texto: 'Cuentas', Componente: Cuentas },
  memoria: { texto: 'Memoria', Componente: Memoria },
  deposito: { texto: 'Depósito', Componente: Deposito },
  transicion: {
    texto: 'Paso a libro oficial',
    roles: ROLES_LECTURA_ADMINISTRACION,
    Componente: Transicion,
  },
};

export default function CuentasAnualesPage() {
  return (
    <Pagina64
      titulo="Cuentas anuales"
      subtitulo="Borrador con la memoria, formulación, firma, aprobación y depósito. Los textos los revisa la asesoría."
      vistas={VISTAS}
    />
  );
}
