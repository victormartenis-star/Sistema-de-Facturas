'use client';

import { Avisos } from './avisos';
import { Cierre } from './cierre';
import { Comite } from './comite';
import { Pagina65 } from './comunes';
import { Empresa } from './empresa';
import { Ficha } from './ficha';

const VISTAS = {
  empresa: { texto: 'Cartera y margen', Componente: Empresa },
  ficha: { texto: 'Ficha por obra', Componente: Ficha },
  avisos: { texto: 'Avisos', Componente: Avisos },
  comite: { texto: 'Comité mensual', Componente: Comite },
  cierre: { texto: 'Cierre de obra', Componente: Cierre },
};

export default function EconomiaObrasPage() {
  return (
    <Pagina65
      titulo="Economía de obras"
      subtitulo="Margen, cartera y avisos de cada obra al cierre de un mes, comité mensual y cierre de obra. El jefe de obra ve solo las suyas."
      vistas={VISTAS}
    />
  );
}
