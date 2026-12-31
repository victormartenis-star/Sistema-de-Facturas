'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  excepcionCompraSchema,
  type ExcepcionCompraInput,
  type LoteCompraDto,
  type TipoExcepcionCompra,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { compraEstrategicaApi } from '@/lib/api';
import {
  importe66,
  NOMBRE_ALERTA,
  pb66,
  RESULTADO_EVALUACION,
  textoAlerta,
  TIPO_EXCEPCION,
} from '@/lib/compra-estrategica';
import { usePermisos } from '@/lib/permisos';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';
import { useCambio66, type Props66 } from './comunes';

export function Cuadro({ periodo, usuario }: Props66) {
  const { can } = usePermisos();
  const [lote, setLote] = useState<LoteCompraDto | null>(null);
  const q = useQuery({
    queryKey: ['fase66', 'indicadores', usuario.id, periodo],
    queryFn: () => compraEstrategicaApi.indicadores(periodo),
    retry: false,
  });
  const cerrar = useCambio66(
    (p: string, clave) => compraEstrategicaApi.cerrarMes(p, clave),
    (p) => `Cuadro de ${p} cerrado`,
  );
  const k = q.data;
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {k && (
        <>
          <section
            aria-label="Resumen del mes"
            className="grid gap-3 sm:grid-cols-4"
          >
            <Dato
              titulo="Ahorro de contratación"
              valor={importe66(k.ahorro.ahorroCents)}
              nota={`${pb66(k.ahorro.ahorroPb)} sobre ${importe66(k.ahorro.presupuestoCents)}`}
            />
            <Dato
              titulo="Lotes adjudicados"
              valor={String(k.disciplina.lotes)}
              nota={`${k.disciplina.conPocasOfertas} con pocas ofertas · ${k.disciplina.noMasBarato} no a la más barata`}
            />
            <Dato
              titulo="Sin justificar"
              valor={String(k.disciplina.sinJustificar)}
              nota="Lotes que incumplen sin excepción aprobada"
            />
            <Dato
              titulo="Rappel devengado"
              valor={importe66(k.acuerdos.rappelDevengadoCents)}
              nota={`${k.acuerdos.vigentes} acuerdos vigentes`}
            />
          </section>
          <div className="flex flex-wrap items-center gap-3">
            {k.cerrado ? (
              <p role="status" className="text-sm text-slate-700">
                Mes cerrado. Huella {k.huella?.slice(0, 12)}…
              </p>
            ) : (
              can('cambiarEstado', 'compra_estrategica') && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={cerrar.isPending}
                  onClick={() => cerrar.mutate(k.periodo)}
                >
                  Cerrar el mes
                </button>
              )
            )}
          </div>
          <Tabla
            nombre="Lotes del mes"
            columnas={[
              'Obra',
              'Lote',
              'Ofertas',
              'Adjudicado',
              'Ahorro',
              'Disciplina',
              'Acciones',
            ]}
          >
            {k.lotes.map((l) => (
              <tr key={l.id} data-testid={`lote-${l.lote}-${l.titulo}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {l.codigoObra}
                </th>
                <td className={celda}>
                  {l.titulo}
                  <span className="block text-xs text-slate-600">
                    {l.lote === 'comparativo' ? 'Comparativo' : 'Petición'} ·{' '}
                    {l.fecha}
                  </span>
                </td>
                <td className={cifra}>{l.disciplina.numeroOfertas}</td>
                <td className={cifra}>{importe66(l.ahorro.adjudicadoCents)}</td>
                <td className={cifra}>
                  {importe66(l.ahorro.ahorroCents)}
                  <span className="block text-xs text-slate-600">
                    {pb66(l.ahorro.ahorroPb)}
                  </span>
                </td>
                <td className={celda}>
                  {l.disciplina.sinJustificar.length ? (
                    l.disciplina.sinJustificar.map((t) => (
                      <span key={t} className="block text-red-700">
                        {TIPO_EXCEPCION[t]}
                      </span>
                    ))
                  ) : (
                    <span className="text-emerald-700">
                      {l.excepciones.length ? 'Justificado' : 'Cumple'}
                    </span>
                  )}
                </td>
                <td className={celda}>
                  {l.disciplina.sinJustificar.length > 0 &&
                    !k.cerrado &&
                    can('editar', 'compra_estrategica') && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setLote(l)}
                      >
                        Pedir excepción
                      </button>
                    )}
                </td>
              </tr>
            ))}
            {k.lotes.length === 0 && (
              <SinFilas columnas={7} texto="No hubo adjudicaciones este mes." />
            )}
          </Tabla>
          <Tabla
            nombre={`Concentración de proveedores (${k.concentracion.desde} a ${k.concentracion.hasta}) · HHI ${k.concentracion.hhi}`}
            columnas={[
              'Proveedor',
              'Compras',
              'Cuota',
              'Acumulado',
              'Evaluación',
              'Alternativas',
            ]}
          >
            {k.concentracion.top.map((t) => (
              <tr key={t.contactId}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {t.nombre ?? '—'}
                  {t.familia && (
                    <span className="block text-xs font-normal text-slate-600">
                      {t.familia}
                    </span>
                  )}
                </th>
                <td className={cifra}>{importe66(t.importeCents)}</td>
                <td className={cifra}>{pb66(t.cuotaPb)}</td>
                <td className={cifra}>{pb66(t.acumuladoPb)}</td>
                <td className={celda}>
                  {t.resultado ? (
                    <Etiqueta {...RESULTADO_EVALUACION[t.resultado]} />
                  ) : (
                    'Sin evaluar'
                  )}
                </td>
                <td className={cifra}>{t.alternativas ?? '—'}</td>
              </tr>
            ))}
            {k.concentracion.top.length === 0 && (
              <SinFilas columnas={6} texto="Sin compras en los 12 meses." />
            )}
          </Tabla>
        </>
      )}
      <Alertas usuario={usuario} periodo={periodo} />
      {lote && <PedirExcepcion lote={lote} onCerrar={() => setLote(null)} />}
    </>
  );
}

const Dato = ({
  titulo,
  valor,
  nota,
}: {
  titulo: string;
  valor: string;
  nota: string;
}) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <h3 className="text-xs text-slate-600">{titulo}</h3>
    <p className="text-xl font-semibold tabular-nums">{valor}</p>
    <p className="text-xs text-slate-600">{nota}</p>
  </div>
);

function Alertas({ usuario }: Props66) {
  const q = useQuery({
    queryKey: ['fase66', 'alertas', usuario.id],
    queryFn: () => compraEstrategicaApi.alertas(),
    retry: false,
  });
  return (
    <>
      <AvisoError error={q.error} />
      {q.data && (
        <Tabla nombre="Alertas de hoy" columnas={['Alerta', 'Detalle']}>
          {q.data.map((a, i) => (
            <tr key={i} data-testid={`alerta-${a.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {NOMBRE_ALERTA[a.tipo]}
              </th>
              <td className={celda}>{textoAlerta(a)}</td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={2} texto="No hay alertas de compras." />
          )}
        </Tabla>
      )}
    </>
  );
}

function PedirExcepcion({
  lote,
  onCerrar,
}: {
  lote: LoteCompraDto;
  onCerrar: () => void;
}) {
  const [tipo, setTipo] = useState<TipoExcepcionCompra>(
    lote.disciplina.sinJustificar[0]!,
  );
  const [motivo, setMotivo] = useState('');
  const r = excepcionCompraSchema.safeParse({
    lote: lote.lote,
    loteId: lote.id,
    tipo,
    motivo,
  });
  const pedir = useCambio66(
    (d: ExcepcionCompraInput, clave) =>
      compraEstrategicaApi.pedirExcepcion(d, clave),
    () => {
      onCerrar();
      return 'Excepción pedida; la decide dirección';
    },
  );
  return (
    <ModalFormulario
      titulo={`Excepción para ${lote.titulo}`}
      texto="Pedir excepción"
      datos={r.data}
      ocupado={pedir.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => pedir.mutate(d)}
    >
      <Selector
        etiqueta="Qué se justifica"
        valor={tipo}
        onCambio={setTipo}
        opciones={Object.fromEntries(
          lote.disciplina.sinJustificar.map((t) => [t, TIPO_EXCEPCION[t]]),
        )}
      />
      <Area etiqueta="Motivo" valor={motivo} onCambio={setMotivo} />
      <p className="text-sm text-slate-600">Entre 10 y 1000 caracteres.</p>
    </ModalFormulario>
  );
}
