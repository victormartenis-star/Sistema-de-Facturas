'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  NOMBRE_TIPOLOGIA_OBRA,
  TIPOLOGIAS_OBRA,
  perfilEconomicoObraSchema,
  type EconomiaObraDto,
  type PerfilEconomicoObraInput,
  type TipologiaObra,
} from '@erp/shared';
import { btnGhostCls, TableSkeleton } from '@/components/ui';
import { contactsApi, economiaObraApi } from '@/lib/api';
import {
  NOMBRE_ESCALON,
  NOMBRE_RIESGO,
  importe65,
  indice65,
  margen65,
  textoAvisoRiesgo,
} from '@/lib/economia-obra';
import { importeEditable } from '@/lib/fiscal';
import { eurosATextoCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Selector } from '../vinculadas/comunes';
import { SelectorObra, useCambio65, useObras, type Props65 } from './comunes';

export function Ficha(props: Props65) {
  const { obras, error } = useObras(props);
  const [id, setId] = useState('');
  return (
    <>
      <AvisoError error={error} />
      <SelectorObra obras={obras} valor={id} onCambio={setId} />
      {id && <FichaObra key={id} projectId={id} {...props} />}
    </>
  );
}

function FichaObra({
  projectId,
  periodo,
  usuario,
}: Props65 & { projectId: string }) {
  const [editando, setEditando] = useState(false);
  const { can } = usePermisos();
  const q = useQuery({
    queryKey: ['fase65', 'ficha', usuario.id, projectId, periodo],
    queryFn: () => economiaObraApi.ficha(projectId, periodo),
    retry: false,
  });
  if (q.isLoading) return <TableSkeleton rows={5} />;
  if (!q.data) return <AvisoError error={q.error} />;
  const f = q.data;
  const m = f.magnitudes;
  return (
    <>
      <section
        aria-label="Resumen de la obra"
        className="space-y-1 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
      >
        <h2 className="font-semibold">
          {f.obra.codigo} · {f.obra.nombre} a {f.corte}
        </h2>
        <p>
          Tipología:{' '}
          {f.perfil ? NOMBRE_TIPOLOGIA_OBRA[f.perfil.tipologia] : 'sin perfil'}
          {f.perfil?.objetivoMargenPb != null &&
            ` · objetivo ${margen65(f.perfil.objetivoMargenPb)}`}
          {can('editar', 'economia_obra') && (
            <button
              type="button"
              className={`${btnGhostCls} ml-3`}
              onClick={() => setEditando(true)}
            >
              {f.perfil ? 'Corregir perfil' : 'Completar perfil'}
            </button>
          )}
        </p>
        <p data-testid="margen-fin-obra">
          Margen previsto a fin de obra: {importe65(f.margenFinObra)}
        </p>
        <p>
          CPI {indice65(f.evm.cpi)} · SPI {indice65(f.evm.spi)} · Provisión
          necesaria {importe65(f.provision.necesaria)}
        </p>
        {f.modificadosAprobados !== '0' && (
          <p className="text-amber-800">
            Modificados aprobados fuera del contrato:{' '}
            {importe65(f.modificadosAprobados)}.
          </p>
        )}
      </section>
      <Tabla
        nombre="Cascada de margen"
        columnas={['Escalón', 'Venta', 'Coste', 'Margen', '%', 'Salto']}
      >
        {f.cascada.map((e) => (
          <tr key={e.escalon} data-testid={`escalon-${e.escalon}`}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {NOMBRE_ESCALON[e.escalon]}
            </th>
            <td className={cifra}>{importe65(e.venta)}</td>
            <td className={cifra}>{importe65(e.coste)}</td>
            <td className={cifra}>{importe65(e.margen)}</td>
            <td className={cifra}>{margen65(e.margenPb)}</td>
            <td className={cifra}>{margen65(e.saltoPb)}</td>
          </tr>
        ))}
      </Tabla>
      <Tabla
        nombre="Producción, certificación, facturación y cobro (a origen)"
        columnas={[
          'Mes',
          'Ejecutada',
          'Del mes',
          'Certificada',
          'Facturada',
          'Cobrada',
          'Obra en curso',
        ]}
      >
        {f.curvas.map((c) => (
          <tr key={c.periodo}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {c.periodo}
            </th>
            <td className={cifra}>{importe65(c.ejecutada)}</td>
            <td className={cifra}>{importe65(c.ejecutadaMes)}</td>
            <td className={cifra}>{importe65(c.certificada)}</td>
            <td className={cifra}>{importe65(c.facturada)}</td>
            <td className={cifra}>{importe65(c.cobrada)}</td>
            <td className={cifra}>{importe65(c.obraEnCurso)}</td>
          </tr>
        ))}
      </Tabla>
      <section
        aria-label="Avisos de hoy"
        className="space-y-1 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
      >
        <h2 className="font-semibold">Avisos de hoy</h2>
        {f.avisos.map((a) => (
          <p key={a.tipo} data-testid={`aviso-${a.tipo}`}>
            <strong>{NOMBRE_RIESGO[a.tipo]}</strong>: {textoAvisoRiesgo(a)}
          </p>
        ))}
        {f.avisos.length === 0 && <p className="text-slate-600">Sin avisos.</p>}
        <p className="text-slate-600">
          Cartera pendiente {importe65(f.cartera.pendiente)} · coste real{' '}
          {importe65(m.costeReal)} · coste previsto {importe65(m.costeEac)}.
        </p>
      </section>
      {editando && (
        <Perfil
          projectId={projectId}
          usuario={usuario}
          actual={f.perfil}
          onCerrar={() => setEditando(false)}
        />
      )}
    </>
  );
}

/** Vacío es sin dato; un cero escrito es cero; lo que no se entiende no vale. */
function aCentimos(texto: string): string | null | undefined {
  if (!texto.trim()) return null;
  if (/^-?0+(,0*)?$/.test(texto.trim())) return '0';
  return eurosATextoCentimos(texto) ?? undefined;
}

function Perfil({
  projectId,
  usuario,
  actual,
  onCerrar,
}: {
  projectId: string;
  usuario: Props65['usuario'];
  actual: EconomiaObraDto['perfil'];
  onCerrar: () => void;
}) {
  const [tipologia, setTipologia] = useState<TipologiaObra>(
    actual?.tipologia ?? 'residencial',
  );
  // La versión es la del perfil que se abrió, aunque la ficha se refresque.
  const [version] = useState(actual?.version);
  const [clienteId, setClienteId] = useState(actual?.clienteId ?? '');
  const [venta, setVenta] = useState(
    actual?.ventaOferta ? importeEditable(actual.ventaOferta) : '',
  );
  const [coste, setCoste] = useState(
    actual?.costeEstudio ? importeEditable(actual.costeEstudio) : '',
  );
  const [objetivo, setObjetivo] = useState(
    actual?.objetivoMargenPb != null
      ? importeEditable(String(actual.objetivoMargenPb))
      : '',
  );
  const clientes = useQuery({
    queryKey: ['fase65', 'clientes', usuario.companyId, usuario.id],
    queryFn: () => contactsApi.list('', ''),
    retry: false,
  });
  const pb = aCentimos(objetivo);
  const r = perfilEconomicoObraSchema.safeParse({
    tipologia,
    clienteId: clienteId || null,
    ventaOfertaCentimos: aCentimos(venta),
    costeEstudioCentimos: aCentimos(coste),
    objetivoMargenPb: typeof pb === 'string' ? Number(pb) : pb,
    // Se conserva la fuente que haya puesto otro canal (MCP).
    fuente: actual?.fuente ?? null,
  });
  const fijar = useCambio65(
    (d: PerfilEconomicoObraInput, clave) =>
      economiaObraApi.fijarPerfil(projectId, d, version, clave),
    () => {
      onCerrar();
      return 'Perfil guardado';
    },
  );
  return (
    <ModalFormulario
      titulo="Perfil económico de la obra"
      texto="Guardar"
      datos={r.data}
      ocupado={fijar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => fijar.mutate(d)}
    >
      <Selector
        etiqueta="Tipología"
        valor={tipologia}
        onCambio={setTipologia}
        opciones={Object.fromEntries(
          TIPOLOGIAS_OBRA.map((t) => [t, NOMBRE_TIPOLOGIA_OBRA[t]]),
        )}
      />
      <Selector
        etiqueta="Cliente"
        valor={clienteId}
        onCambio={setClienteId}
        vacio="Sin cliente"
        opciones={Object.fromEntries(
          (clientes.data ?? [])
            .filter((c) => c.kind !== 'proveedor')
            .map((c) => [c.id, c.legalName]),
        )}
      />
      <Campo
        etiqueta="Venta del estudio"
        placeholder="0,00"
        valor={venta}
        onCambio={setVenta}
      />
      <Campo
        etiqueta="Coste del estudio"
        placeholder="0,00"
        valor={coste}
        onCambio={setCoste}
      />
      <Campo
        etiqueta="Margen objetivo (%)"
        placeholder="12,50"
        valor={objetivo}
        onCambio={setObjetivo}
      />
      <p className="text-sm text-slate-600">
        La venta y el coste del estudio van juntos o ninguno.
      </p>
    </ModalFormulario>
  );
}
