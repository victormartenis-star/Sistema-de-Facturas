'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  tieneRol,
  type UserDto,
  type DeterioroDto,
  type RetencionObraDto,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import { calidadActivosApi as api } from '@/lib/api';
import { PageHeader, btnPrimaryCls, btnGhostCls } from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { FormularioActivos, type OperacionActivos } from './formulario';

const euros = (texto: string) => {
  const c = BigInt(texto);
  const a = c < 0n ? -c : c;
  return `${c < 0n ? '−' : ''}${(a / 100n).toLocaleString('es-ES')},${String(a % 100n).padStart(2, '0')} €`;
};
const hoy = () => new Date().toISOString().slice(0, 10);
export default function CalidadActivosPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_INTERNOS))
    return (
      <p role="alert">
        No tienes permiso para consultar la calidad de activos.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}
function Panel({ usuario }: { usuario: UserDto }) {
  const [fecha, setFecha] = useState(hoy);
  const [trimestre, setTrimestre] = useState(() => {
    const ahora = new Date();
    const anterior = Math.floor(ahora.getUTCMonth() / 3);
    return `${ahora.getUTCFullYear() - (anterior === 0 ? 1 : 0)}-T${anterior || 4}`;
  });
  const [seleccionado, seleccionar] = useState('');
  const [operacion, operar] = useState<OperacionActivos | null>(null);
  const empresa = tieneRol(usuario.role, ROLES_LECTURA_ADMINISTRACION);
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const aprueba = tieneRol(usuario.role, ROLES_APROBADOR);
  const clave = (...partes: unknown[]) => [
    'fase59',
    usuario.companyId,
    usuario.id,
    usuario.role,
    ...partes,
  ];
  const expedientes = useQuery({
    queryKey: clave('expedientes'),
    queryFn: () => api.deterioros(),
    enabled: empresa,
    retry: false,
  });
  const detalle = useQuery({
    queryKey: clave('detalle', seleccionado),
    queryFn: () => api.detalle(seleccionado),
    enabled: empresa && !!seleccionado,
    retry: false,
  });
  const dudosos = useQuery({
    queryKey: clave('dudosos', fecha),
    queryFn: () => api.dudosos(fecha),
    enabled: empresa && /^\d{4}-\d{2}-\d{2}$/.test(fecha),
    retry: false,
  });
  const retenciones = useQuery({
    queryKey: clave('retenciones', fecha),
    queryFn: () => api.retenciones(fecha),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(fecha),
    retry: false,
  });
  const revision = useQuery({
    queryKey: clave('revision', trimestre),
    queryFn: () => api.revision(trimestre),
    enabled: empresa && /^\d{4}-T[1-4]$/.test(trimestre),
    retry: false,
  });
  const decidir = (
    accion: OperacionActivos['accion'],
    expediente: DeterioroDto,
  ) => {
    if (!aprueba || expediente.propuestoPor === usuario.id) return;
    operar({ accion, expediente });
  };
  const prever = (retencion: RetencionObraDto) => {
    if (escribe) operar({ accion: 'prevision', retencion });
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Calidad de activos"
        subtitle="Expedientes con doble persona, recobro, retenciones y revisión trimestral."
      />
      <div className="max-w-xs">
        <Campo
          etiqueta="Fecha de consulta"
          type="date"
          valor={fecha}
          onCambio={setFecha}
        />
      </div>
      {empresa && (
        <>
          <Seccion
            titulo="Expedientes de deterioro"
            acciones={
              escribe && (
                <button
                  className={btnPrimaryCls}
                  onClick={() => operar({ accion: 'proponer' })}
                >
                  Proponer deterioro
                </button>
              )
            }
          >
            <AvisoError error={expedientes.error} />
            {expedientes.isPending && <p>Cargando expedientes…</p>}
            <p>
              La aprobación, reversión y baja requieren una persona distinta del
              proponente.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {[
                      'Referencia',
                      'Tipo',
                      'Cuenta',
                      'Estado',
                      'Importe propuesto o vigente',
                      'Acciones',
                    ].map((t) => (
                      <th key={t} className="p-2">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {expedientes.data?.items.map((x) => (
                    <tr key={x.id} className="border-t">
                      <td className="p-2">
                        <button
                          className={btnGhostCls}
                          onClick={() => seleccionar(x.id)}
                        >
                          {x.referencia}
                        </button>
                      </td>
                      <td>
                        {x.tipo}
                        {x.historico && ' (histórico)'}
                      </td>
                      <td>{x.cuenta}</td>
                      <td>{x.estado}</td>
                      <td>
                        {x.estado === 'aprobado'
                          ? euros(x.vigenteCentimos)
                          : x.estado === 'propuesto'
                            ? `${euros(x.importeCentimos)} propuestos`
                            : '—'}
                      </td>
                      <td>
                        {aprueba &&
                          x.propuestoPor !== usuario.id &&
                          x.estado === 'propuesto' && (
                            <>
                              <button
                                className={btnGhostCls}
                                onClick={() => decidir('aprobar', x)}
                              >
                                Aprobar
                              </button>
                              <button
                                className={btnGhostCls}
                                onClick={() => decidir('rechazar', x)}
                              >
                                Rechazar
                              </button>
                            </>
                          )}
                        {aprueba &&
                          x.propuestoPor !== usuario.id &&
                          x.estado === 'aprobado' && (
                            <>
                              <button
                                className={btnGhostCls}
                                onClick={() => decidir('revertir', x)}
                              >
                                Revertir
                              </button>
                              {x.tipo === 'credito' && (
                                <button
                                  className={btnGhostCls}
                                  onClick={() => decidir('baja', x)}
                                >
                                  Dar de baja
                                </button>
                              )}
                            </>
                          )}
                        {aprueba &&
                          x.propuestoPor === usuario.id &&
                          (x.estado === 'propuesto' ||
                            x.estado === 'aprobado') && (
                            <span>Otra persona debe decidir (SoD)</span>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {expedientes.data?.items.length === 0 && <p>No hay expedientes.</p>}
            <AvisoError error={detalle.error} />
            {detalle.data && (
              <article
                className="space-y-2 rounded border p-4"
                aria-label="Detalle del expediente"
              >
                <h3 className="font-semibold">{detalle.data.referencia}</h3>
                <p>{detalle.data.motivo}</p>
                <p>
                  Valor contable: {euros(detalle.data.valorContableCentimos)} ·
                  Recuperable: {euros(detalle.data.valorRecuperableCentimos)} ·
                  Revertido: {euros(detalle.data.revertidoCentimos)}
                </p>
                <p>
                  Deducible:{' '}
                  {detalle.data.deducible === null
                    ? 'Pendiente de evaluar'
                    : detalle.data.deducible
                      ? 'Sí'
                      : 'No'}
                </p>
                {detalle.data.requisitosFiscales && (
                  <p>
                    {[
                      ...detalle.data.requisitosFiscales.cumplidos,
                      ...detalle.data.requisitosFiscales.faltan,
                    ].join(' · ')}
                  </p>
                )}
                <p>
                  Obra: {detalle.data.projectId ?? '—'} · Factura:{' '}
                  {detalle.data.invoiceId ?? '—'} · Asiento:{' '}
                  {detalle.data.asientoId ?? '—'}
                </p>
                {detalle.data.motivoRevision && (
                  <p>Motivo de revisión: {detalle.data.motivoRevision}</p>
                )}
                {detalle.data.asientoBajaId && (
                  <p>Asiento de baja: {detalle.data.asientoBajaId}</p>
                )}
                <p>
                  Evidencias:{' '}
                  {detalle.data.documentos.join(', ') || 'Sin documentos'}
                </p>
                {detalle.data.gestiones.map((g) => (
                  <p key={g.id}>
                    {g.fecha} · {g.tipo} · {g.resultado} · Próxima:{' '}
                    {g.proximaFecha ?? '—'} {g.proximaAccion}
                  </p>
                ))}
              </article>
            )}
          </Seccion>
          <Seccion titulo="Dudoso cobro y gestiones">
            <AvisoError error={dudosos.error} />
            {dudosos.data && (
              <p>
                Pendiente: {euros(dudosos.data.pendienteCentimos)} · Sin gestión
                reciente: {dudosos.data.sinGestion}
              </p>
            )}
            {dudosos.data?.items.map((x) => (
              <article key={x.id} className="rounded border p-3">
                <h3>
                  {x.referencia} · {x.cliente} · {x.factura}
                </h3>
                <p>
                  {euros(x.pendienteDudosoCentimos)} · {x.diasSinGestion} días
                  sin gestión · Próxima: {x.proximaFecha ?? '—'}{' '}
                  {x.proximaAccion}
                </p>
                <p>
                  {x.requisitosHoy.deducible
                    ? 'Cumple requisitos fiscales'
                    : x.requisitosHoy.faltan.join(' · ')}
                </p>
                {escribe && x.estado !== 'baja' && (
                  <button
                    className={btnGhostCls}
                    onClick={() => operar({ accion: 'gestion', expediente: x })}
                  >
                    Registrar gestión
                  </button>
                )}
              </article>
            ))}
          </Seccion>
        </>
      )}
      <Seccion titulo="Retenciones y previsión de liberación">
        <AvisoError error={retenciones.error} />
        {retenciones.data && (
          <>
            <p>
              Total pendiente: {euros(retenciones.data.totalCentimos)} ·
              Vencido: {euros(retenciones.data.vencidasCentimos)}
            </p>
            <div className="flex flex-wrap gap-4">
              {retenciones.data.tramos.map((t) => (
                <p key={t.tramo}>
                  {
                    {
                      hasta_1: 'Menos de 1 año',
                      '1_2': '1–2 años',
                      '2_3': '2–3 años',
                      mas_3: '3 años o más',
                    }[t.tramo]
                  }
                  : {euros(t.pendienteCentimos)}
                </p>
              ))}
            </div>
            <p>
              Previsión de cobro:{' '}
              {retenciones.data.previsionCobro
                .map((p) => `${p.mes}: ${euros(p.centimos)}`)
                .join(' · ') || 'Sin retenciones'}
            </p>
          </>
        )}
        {retenciones.data?.items.map((x) => (
          <article key={x.id} className="rounded border p-3">
            <h3>
              {x.obra ?? 'Sin obra'} · {x.factura} · {x.cliente}
            </h3>
            <p>
              {euros(x.pendienteCentimos)} · Liberación prevista: {x.prevista} (
              {x.fuente.replaceAll('_', ' ')}) {x.vencida && '· Vencida'}
            </p>
            {x.motivoManual && <p>{x.motivoManual}</p>}
            {escribe && (
              <button className={btnGhostCls} onClick={() => prever(x)}>
                Cambiar previsión
              </button>
            )}
          </article>
        ))}
      </Seccion>
      {empresa && (
        <Seccion titulo="Revisión trimestral">
          <div className="max-w-xs">
            <Campo
              etiqueta="Trimestre"
              valor={trimestre}
              onCambio={setTrimestre}
              placeholder="2026-T3"
            />
          </div>
          <AvisoError error={revision.error} />
          {revision.data && (
            <>
              <p>
                {revision.data.firmada
                  ? `Firmada el ${revision.data.firmada.en.slice(0, 10)}`
                  : 'Pendiente de firma'}{' '}
                · Alertas: {revision.data.alertas}
              </p>
              {revision.data.firmada?.notas && (
                <p>Notas de revisión: {revision.data.firmada.notas}</p>
              )}
              <p>
                Expedientes abiertos:{' '}
                {revision.data.expedientesAbiertos
                  .map((x) => x.referencia)
                  .join(', ') || 'Ninguno'}
              </p>
              {revision.data.deterioroSinExpediente.map((x) => (
                <p key={x.clave}>
                  {x.cuentas}: mayor {euros(x.mayorCentimos)} · expedientes{' '}
                  {euros(x.expedientesCentimos)} · diferencia{' '}
                  {euros(x.diferenciaCentimos)}
                </p>
              ))}
              <p>
                Dudosos sin gestión:{' '}
                {revision.data.dudososSinGestion
                  .map((x) => `${x.referencia} (${x.diasSinGestion} días)`)
                  .join(', ') || 'Ninguno'}
              </p>
              <p>
                Retenciones vencidas:{' '}
                {revision.data.retencionesVencidas.partidas} ·{' '}
                {euros(revision.data.retencionesVencidas.centimos)}
              </p>
              {aprueba && !revision.data.firmada && (
                <button
                  className={btnPrimaryCls}
                  disabled={
                    revision.data.expedientesAbiertos.length > 0 ||
                    revision.data.fecha > hoy()
                  }
                  onClick={() => operar({ accion: 'firmar', trimestre })}
                >
                  Firmar revisión
                </button>
              )}
            </>
          )}
        </Seccion>
      )}
      {operacion && (
        <FormularioActivos
          usuario={usuario}
          operacion={operacion}
          onCerrar={() => operar(null)}
        />
      )}
    </div>
  );
}
