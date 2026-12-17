'use client';

import { ROLES_LECTURA_ADMINISTRACION } from '@erp/shared';
import { Pagina64 } from '../cuentas-anuales/comunes';
import { Cuadre } from './cuadre';
import { Expedientes } from './expedientes';
import { Intereses } from './intereses';
import { Limites } from './limites';
import { Operaciones } from './operaciones';
import { Partes } from './partes';
import { Resumen } from './resumen';
import { SocioUnico } from './socio-unico';

const VISTAS = {
  resumen: { texto: 'Resumen', Componente: Resumen },
  partes: { texto: 'Partes y cuentas', Componente: Partes },
  operaciones: { texto: 'Operaciones', Componente: Operaciones },
  limites: { texto: 'Límites', Componente: Limites },
  expedientes: { texto: 'Valor de mercado', Componente: Expedientes },
  socio: { texto: 'Socio único', Componente: SocioUnico },
  intereses: { texto: 'Intereses', Componente: Intereses },
  cuadre: { texto: 'Cuadre con el grupo', Componente: Cuadre },
};

export default function VinculadasPage() {
  return (
    <Pagina64
      titulo="Operaciones vinculadas"
      subtitulo="Operaciones con el socio único, los administradores y las sociedades del grupo. Los límites, los tipos de interés y las retenciones los valida la asesoría."
      vistas={VISTAS}
      roles={ROLES_LECTURA_ADMINISTRACION}
      sinPermiso="No tienes permiso para consultar las operaciones vinculadas."
    />
  );
}
