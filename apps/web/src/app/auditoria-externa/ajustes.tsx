'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type AjusteAuditoriaDto,
  type CrearAjusteAuditoriaInput,
  type DecidirAjusteAuditoriaInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { auditoriaExternaApi } from '@/lib/api';
import { ESTADOS_AJUSTE, validarAjuste } from '@/lib/cuentas-auditoria';
import { importeFiscal } from '@/lib/fiscal';
import { usePermisos } from '@/lib/permisos';
import {
  Campo,
  ModalFormulario,
  useCambio64,
  type Props64,
} from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';

type Decision = DecidirAjusteAuditoriaInput['estado'];

const DECISIONES: Record<
  AjusteAuditoriaDto['estado'],
  { estado: Decision; texto: string }[]
> = {
  propuesto: [
    { estado: 'aceptado', texto: 'Aceptar' },
    { estado: 'rechazado', texto: 'Rechazar' },
  ],
  aceptado: [
    { estado: 'contabilizado', texto: 'Contabilizar' },
    { estado: 'rechazado', texto: 'Rechazar' },
  ],
  contabilizado: [{ estado: 'anulado', texto: 'Anular' }],
  rechazado: [],
  anulado: [],
};

export function Ajustes({ ejercicio, usuario }: Props64) {
  const [creando, setCreando] = useState(false);
  const [abierto, setAbierto] = useState<{
    a: AjusteAuditoriaDto;
    estado: Decision;
    texto: string;
  } | null>(null);
  const q = useQuery({
    queryKey: ['fase64', 'ajustes', usuario.id, ejercicio],
    queryFn: () => auditoriaExternaApi.ajustes(ejercicio),
    retry: false,
  });
  const decidir = useCambio64(
    (d: { a: AjusteAuditoriaDto } & DecidirAjusteAuditoriaInput, clave) =>
      auditoriaExternaApi.decidirAjuste(
        d.a.id,
        { estado: d.estado, motivo: d.motivo },
        d.a.version,
        clave,
      ),
    (d) => {
      setAbierto(null);
      return `Ajuste ${ESTADOS_AJUSTE[d.estado].texto.toLowerCase()}`;
    },
  );
  const { can } = usePermisos();
  const dirige = can('cambiarEstado', 'cierre_ejercicio');
  return (
    <>
      {can('cambiarEstado', 'contabilidad') && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Proponer ajuste
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Ajustes de ${ejercicio}`}
          columnas={[
            'Ajuste',
            'Apuntes',
            'Efecto en el resultado',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.ajustes.map((a) => (
            <tr key={a.id} data-testid={`ajuste-${a.referencia}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {a.descripcion}
                <span className="block text-xs font-normal text-slate-600">
                  {a.tipo === 'ajuste' ? 'Ajuste' : 'Reclasificación'},{' '}
                  {a.referencia}
                </span>
              </th>
              <td className={celda}>
                {a.lineas.map((l, i) => (
                  <span key={i} className="block whitespace-nowrap">
                    {l.cuenta}:{' '}
                    {l.debeCentimos === '0'
                      ? `haber ${importeFiscal(l.haberCentimos)}`
                      : `debe ${importeFiscal(l.debeCentimos)}`}
                  </span>
                ))}
              </td>
              <td className={celda}>
                {importeFiscal(a.efectoResultadoCentimos)}
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADOS_AJUSTE[a.estado]} />
                {a.motivo && (
                  <span className="block text-xs text-slate-600">
                    {a.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>
                <div className="flex flex-wrap gap-1">
                  {dirige &&
                    DECISIONES[a.estado].map((d) =>
                      d.estado === 'aceptado' &&
                      a.propuestoPor === usuario.id ? (
                        <span key={d.estado} className="text-xs text-slate-600">
                          Lo acepta otra persona.
                        </span>
                      ) : (
                        <button
                          key={d.estado}
                          type="button"
                          className={btnGhostCls}
                          onClick={() => setAbierto({ a, ...d })}
                        >
                          {d.texto}
                        </button>
                      ),
                    )}
                </div>
              </td>
            </tr>
          ))}
          {q.data.ajustes.length === 0 && (
            <SinFilas columnas={5} texto="No hay ajustes propuestos." />
          )}
        </Tabla>
      )}
      {creando && (
        <Proponer ejercicio={ejercicio} onCerrar={() => setCreando(false)} />
      )}
      {abierto && (
        <DecisionModal
          titulo={`${abierto.texto} el ajuste`}
          descripcion={
            abierto.estado === 'contabilizado'
              ? `«${abierto.a.descripcion}» se contabiliza con fecha 31 de diciembre de ${ejercicio}.`
              : abierto.estado === 'anulado'
                ? `Se crea el asiento contrario de «${abierto.a.descripcion}».`
                : abierto.a.descripcion
          }
          pideMotivo={
            abierto.estado === 'rechazado' || abierto.estado === 'anulado'
          }
          ocupado={decidir.isPending}
          onConfirmar={(motivo) =>
            decidir.mutate({ a: abierto.a, estado: abierto.estado, motivo })
          }
          onCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}

function Proponer({
  ejercicio,
  onCerrar,
}: {
  ejercicio: number;
  onCerrar: () => void;
}) {
  const vacia = { cuenta: '', debe: '', haber: '' };
  const [tipo, setTipo] = useState<'ajuste' | 'reclasificacion'>('ajuste');
  const [descripcion, setDescripcion] = useState('');
  const [referencia, setReferencia] = useState('');
  const [lineas, setLineas] = useState([vacia, vacia]);
  const r = validarAjuste({ ejercicio, tipo, descripcion, referencia, lineas });
  const proponer = useCambio64(
    (d: CrearAjusteAuditoriaInput, clave) =>
      auditoriaExternaApi.proponerAjuste(d, clave),
    () => {
      onCerrar();
      return 'Ajuste propuesto';
    },
  );
  const cambiar = (i: number, cambio: Partial<typeof vacia>) =>
    setLineas(lineas.map((l, j) => (j === i ? { ...l, ...cambio } : l)));
  return (
    <ModalFormulario
      titulo={`Ajuste de auditoría de ${ejercicio}`}
      texto="Proponer"
      datos={r.datos}
      ocupado={proponer.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => proponer.mutate(d)}
    >
      <label className="block">
        <span className={labelCls}>Tipo</span>
        <select
          className={fieldCls}
          value={tipo}
          onChange={(e) => setTipo(e.target.value as typeof tipo)}
        >
          <option value="ajuste">Ajuste</option>
          <option value="reclasificacion">
            Reclasificación (no cambia el resultado)
          </option>
        </select>
      </label>
      <Campo
        etiqueta="Descripción"
        valor={descripcion}
        onCambio={setDescripcion}
      />
      <Campo
        etiqueta="Referencia del auditor"
        valor={referencia}
        onCambio={setReferencia}
      />
      {lineas.map((l, i) => (
        <div key={i} className="grid grid-cols-3 gap-2">
          <Campo
            etiqueta={`Cuenta ${i + 1}`}
            valor={l.cuenta}
            onCambio={(cuenta) => cambiar(i, { cuenta })}
          />
          <Campo
            etiqueta={`Debe ${i + 1}`}
            placeholder="0,00"
            valor={l.debe}
            onCambio={(debe) => cambiar(i, { debe })}
          />
          <Campo
            etiqueta={`Haber ${i + 1}`}
            placeholder="0,00"
            valor={l.haber}
            onCambio={(haber) => cambiar(i, { haber })}
          />
        </div>
      ))}
      <button
        type="button"
        className={btnGhostCls}
        onClick={() => setLineas([...lineas, vacia])}
      >
        Añadir apunte
      </button>
      {r.error && (
        <p role="alert" className="text-sm text-red-800">
          {r.error}
        </p>
      )}
      {r.datos && (
        <p className="text-sm">
          Efecto en el resultado: {importeFiscal(r.efecto)}
        </p>
      )}
    </ModalFormulario>
  );
}
