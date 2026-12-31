'use client';

import { ROLES_INTERNOS, ROLES_LECTURA_ADMINISTRACION } from '@erp/shared';
import { Acuerdos } from './acuerdos';
import { Banco } from './banco';
import { Pagina66 } from './comunes';
import { Cuadro } from './cuadro';
import { Excepciones } from './excepciones';
import { Proveedores } from './proveedores';

// Los mismos roles que la API: el jefe de obra solo consulta el banco.
const VISTAS = {
  cuadro: {
    texto: 'Cuadro de compras',
    Componente: Cuadro,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  banco: {
    texto: 'Banco de precios',
    Componente: Banco,
    roles: ROLES_INTERNOS,
  },
  proveedores: {
    texto: 'Evaluación de proveedores',
    Componente: Proveedores,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  acuerdos: {
    texto: 'Acuerdos marco',
    Componente: Acuerdos,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  excepciones: {
    texto: 'Excepciones',
    Componente: Excepciones,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
};

export default function CompraEstrategicaPage() {
  return <Pagina66 vistas={VISTAS} />;
}
