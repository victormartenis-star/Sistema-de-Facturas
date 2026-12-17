'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  proponerInteresesSchema,
  type DecidirInteresesInput,
  type InteresVinculadoDto,
  type ProponerInteresesInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { pctBps } from '@/lib/importes';
import { pctABps } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { ESTADOS_INTERES } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Selector, useCambio60, usePartes, type Props60 } from './comunes';

type Decision = DecidirInteresesInput['estado'];
const DECISIONES: Record<
  InteresVinculadoDto['estado'],
  { estado: Decision; texto: string }[]
> = {
  propuesto: [
    { estado: 'contabilizado', texto: 'Contabilizar' },
    { estado: 'rechazado', texto: 'Rechazar' },
  ],
  contabilizado: [{ estado: 'anulado', texto: 'Anular' }],
  rechazado: [],
  anulado: [],
};

export function Intereses({ ejercicio, usuario }: Props60) {
  const [creando, setCreando] = useState(false);
  const [abierto, setAbierto] = useState<{
    i: InteresVinculadoDto;
    estado: Decision;
    texto: string;
  } | null>(null);
  const partes = usePartes(usuario);
  const q = useQuery({
    queryKey: ['fase60', 'intereses', usuario.id, ejercicio],
    queryFn: () => vinculadasApi.intereses(ejercicio),
    retry: false,
  });
  const decidir = useCambio60(
    (d: { i: InteresVinculadoDto } & DecidirInteresesInput, clave) =>
      vinculadasApi.decidirIntereses(
        d.i.id,
        { estado: d.estado, motivo: d.motivo },
        d.i.version,
        clave,
      ),
    (d) => {
      setAbierto(null);
      return `Intereses: ${ESTADOS_INTERES[d.estado].texto.toLowerCase()}`;
    },
  );
  const { can } = usePermisos();
  const dirige = can('cambiarEstado', 'cierre_ejercicio');
  return (
    <>
      {can('editar', 'contabilidad') && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Calcular intereses
        </button>
      )}
      <AvisoError error={q.error ?? partes.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Intereses de ${ejercicio}`}
          columnas={['Periodo', 'Cálculo', 'Asiento', 'Estado', 'Acciones']}
        >
          {q.data.intereses.map((i) => (
            <tr key={i.id} data-testid={`interes-${i.cuenta}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                Cuenta {i.cuenta}
                <span className="block text-xs font-normal text-slate-600">
                  {i.desde} a {i.hasta}
                </span>
              </th>
              <td className={celda}>
                {pctBps(i.tipoPb)} sobre {i.baseDias} días
                <span className="block text-xs text-slate-600">
                  {i.fundamento}
                </span>
                {i.aFavorCentimos !== '0' && (
                  <span className="block text-xs">
                    A favor: {importeFiscal(i.aFavorCentimos)}
                  </span>
                )}
                {i.enContraCentimos !== '0' && (
                  <span className="block text-xs">
                    En contra: {importeFiscal(i.enContraCentimos)}
                  </span>
                )}
                {i.retencionCentimos !== '0' && (
                  <span className="block text-xs">
                    Retención del {pctBps(i.retencionPb)}:{' '}
                    {importeFiscal(i.retencionCentimos)}
                  </span>
                )}
              </td>
              <td className={celda}>
                {i.apuntes.map((l) => (
                  <span key={l.cuenta} className="block whitespace-nowrap">
                    {l.cuenta}:{' '}
                    {l.debeCentimos === '0'
                      ? `haber ${importeFiscal(l.haberCentimos)}`
                      : `debe ${importeFiscal(l.debeCentimos)}`}
                  </span>
                ))}
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADOS_INTERES[i.estado]} />
                {i.motivo && (
                  <span className="block text-xs text-slate-600">
                    {i.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>
                <div className="flex flex-wrap gap-1">
                  {dirige &&
                    DECISIONES[i.estado].map((d) =>
                      d.estado === 'contabilizado' &&
                      i.propuestoPor === usuario.id ? (
                        <span key={d.estado} className="text-xs text-slate-600">
                          Los contabiliza otra persona.
                        </span>
                      ) : (
                        <button
                          key={d.estado}
                          type="button"
                          className={btnGhostCls}
                          onClick={() => setAbierto({ i, ...d })}
                        >
                          {d.texto}
                        </button>
                      ),
                    )}
                </div>
              </td>
            </tr>
          ))}
          {q.data.intereses.length === 0 && (
            <SinFilas columnas={5} texto="No hay intereses calculados." />
          )}
        </Tabla>
      )}
      <p className="text-sm text-slate-600">
        La retención queda en la cuenta 4751. El borrador del modelo 123 todavía
        no la recoge: hay que añadirla al declararlo.
      </p>
      {creando && (
        <Calcular
          ejercicio={ejercicio}
          cuentas={Object.fromEntries(
            partes.cuentas.map((c) => [
              c.id,
              `${c.cuenta} · ${partes.nombre(c.parteId)}`,
            ]),
          )}
          onCerrar={() => setCreando(false)}
        />
      )}
      {abierto && (
        <DecisionModal
          titulo={`${abierto.texto} los intereses`}
          descripcion={
            abierto.estado === 'contabilizado'
              ? `Se crea el asiento con fecha ${abierto.i.hasta}.`
              : abierto.estado === 'anulado'
                ? 'Se crea el asiento contrario y el periodo queda libre.'
                : 'El periodo queda libre para volver a calcular.'
          }
          pideMotivo={abierto.estado !== 'contabilizado'}
          topeMotivo={240}
          ocupado={decidir.isPending}
          onConfirmar={(motivo) =>
            decidir.mutate({ i: abierto.i, estado: abierto.estado, motivo })
          }
          onCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}

function Calcular({
  ejercicio,
  cuentas,
  onCerrar,
}: {
  ejercicio: number;
  cuentas: Record<string, string>;
  onCerrar: () => void;
}) {
  const [cuentaVinculadaId, setCuenta] = useState('');
  const [desde, setDesde] = useState(`${ejercicio}-01-01`);
  const [hasta, setHasta] = useState(`${ejercicio}-12-31`);
  const [tipo, setTipo] = useState('');
  const [base, setBase] = useState<'365' | '360'>('365');
  const [fundamento, setFundamento] = useState('');
  const [retencion, setRetencion] = useState('');
  const [cuentaGasto, setCuentaGasto] = useState('');
  const [cuentaIngreso, setCuentaIngreso] = useState('');
  const r = proponerInteresesSchema.safeParse({
    cuentaVinculadaId,
    desde,
    hasta,
    tipoPb: pctABps(tipo),
    baseDias: Number(base),
    fundamento,
    // Sin valor por defecto: 0 también hay que escribirlo.
    retencionPb: pctABps(retencion),
    cuentaGasto: cuentaGasto.trim() || undefined,
    cuentaIngreso: cuentaIngreso.trim() || undefined,
  });
  const proponer = useCambio60(
    (d: ProponerInteresesInput, clave) =>
      vinculadasApi.proponerIntereses(d, clave),
    () => {
      onCerrar();
      return 'Intereses propuestos';
    },
  );
  return (
    <ModalFormulario
      titulo="Calcular intereses de mercado"
      texto="Proponer"
      datos={r.data}
      ocupado={proponer.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => proponer.mutate(d)}
    >
      <Selector
        etiqueta="Cuenta asignada"
        valor={cuentaVinculadaId}
        onCambio={setCuenta}
        opciones={cuentas}
        vacio="Sin elegir"
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <Campo etiqueta="Desde" type="date" valor={desde} onCambio={setDesde} />
        <Campo etiqueta="Hasta" type="date" valor={hasta} onCambio={setHasta} />
        <Campo
          etiqueta="Tipo anual (%)"
          placeholder="0,00"
          valor={tipo}
          onCambio={setTipo}
        />
        <Campo
          etiqueta="Retención (%)"
          placeholder="0 si no hay"
          valor={retencion}
          onCambio={setRetencion}
        />
        <Campo
          etiqueta="Cuenta de gasto (662)"
          valor={cuentaGasto}
          onCambio={setCuentaGasto}
        />
        <Campo
          etiqueta="Cuenta de ingreso (762)"
          valor={cuentaIngreso}
          onCambio={setCuentaIngreso}
        />
      </div>
      <Selector
        etiqueta="Días del año"
        valor={base}
        onCambio={setBase}
        opciones={{ '365': '365', '360': '360' }}
      />
      <Campo
        etiqueta="De dónde sale el tipo"
        valor={fundamento}
        onCambio={setFundamento}
      />
    </ModalFormulario>
  );
}
