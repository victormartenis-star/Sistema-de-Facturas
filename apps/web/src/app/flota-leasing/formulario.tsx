'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ROLES_APROBADOR,
  estudioCancelacionSchema,
  estudioCompraSchema,
  leasingSchema,
  rechazarEstudioSchema,
  tieneRol,
  vincularSeguroSchema,
  type EstudioLeasingDto,
  type LeasingDto,
  type UserDto,
} from '@erp/shared';
import { equiposApi, flotaLeasingApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { selectCls } from '@/components/ui';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { useCambio } from '../umbrales/comunes';

export type OperacionFlota =
  | { accion: 'alta' }
  | { accion: 'compra' }
  | { accion: 'cancelacion'; leasing: LeasingDto }
  | { accion: 'aprobar' | 'rechazar'; estudio: EstudioLeasingDto }
  | {
      accion: 'vincular';
      poliza?: { id: string; numero: string; version: number };
    };

const titulos: Record<OperacionFlota['accion'], string> = {
  alta: 'Alta de leasing',
  compra: 'Estudio: compra al contado o leasing',
  cancelacion: 'Estudio de cancelación anticipada',
  aprobar: 'Aprobar estudio',
  rechazar: 'Rechazar estudio',
  vincular: 'Póliza de flota',
};
/** Campos numéricos (plazo y puntos básicos); los céntimos van como texto. */
const NUMERICOS = new Set([
  'plazoMeses',
  'tipoInteresPb',
  'comisionCancelacionPb',
  'tasaDescuentoPb',
]);

export function FormularioFlota({
  o,
  usuario,
  polizas,
  onCerrar,
}: {
  o: OperacionFlota;
  usuario: UserDto;
  polizas: { id: string; numero: string; version: number }[];
  onCerrar: () => void;
}) {
  const { can } = usePermisos();
  const [poliza, setPoliza] = useState(
    o.accion === 'vincular' ? (o.poliza ?? null) : null,
  );
  const [valores, setValores] = useState<Record<string, string>>({
    fecha: new Date().toISOString().slice(0, 10),
  });
  const equipos = useQuery({
    queryKey: ['fase42', usuario.companyId, usuario.id, 'equipos'],
    queryFn: () => equiposApi.list(),
    enabled: ['alta', 'compra', 'vincular'].includes(o.accion),
    retry: false,
  });
  const decide = o.accion === 'aprobar' || o.accion === 'rechazar';
  const permitido = decide
    ? can('cambiarEstado', 'flota_leasing') &&
      tieneRol(usuario.role, ROLES_APROBADOR) &&
      o.estudio.propuestoPor !== usuario.id
    : can('crear', 'flota_leasing');
  const guardar = useCambio(
    async (d: Record<string, unknown>, clave: string) => {
      if (!permitido) throw new Error('No tienes permiso para esta acción');
      switch (o.accion) {
        case 'alta':
          return flotaLeasingApi.alta(d, clave);
        case 'compra':
          return flotaLeasingApi.proponerCompra(d, clave);
        case 'cancelacion':
          return flotaLeasingApi.proponerCancelacion(o.leasing.id, d, clave);
        case 'vincular': {
          const { polizaId, version, ...resto } = d;
          return flotaLeasingApi.vincularSeguro(
            String(polizaId),
            Number(version),
            resto,
            clave,
          );
        }
        default:
          return flotaLeasingApi.decidir(
            o.estudio.id,
            o.estudio.version,
            o.accion,
            d,
            clave,
          );
      }
    },
    () => 'Operación registrada',
    'fase42',
  );
  const campo = (nombre: string, etiqueta: string, type = 'text') => (
    <Campo
      key={nombre}
      etiqueta={etiqueta}
      type={type}
      valor={valores[nombre] ?? ''}
      onCambio={(v) => setValores((anterior) => ({ ...anterior, [nombre]: v }))}
    />
  );
  const referencia = (
    nombre: string,
    etiqueta: string,
    opciones: { id: string; nombre: string }[],
    vacia = 'Selecciona…',
  ) => (
    <label className="block">
      {etiqueta}
      <select
        className={selectCls}
        value={valores[nombre] ?? ''}
        onChange={(e) =>
          setValores((v) => ({ ...v, [nombre]: e.target.value }))
        }
      >
        <option value="">{vacia}</option>
        {opciones.map((v) => (
          <option key={v.id} value={v.id}>
            {v.nombre}
          </option>
        ))}
      </select>
    </label>
  );
  const tomar = (...nombres: string[]) =>
    Object.fromEntries(
      nombres
        .filter((n) => valores[n] !== undefined && valores[n] !== '')
        .map((n) => [n, NUMERICOS.has(n) ? Number(valores[n]) : valores[n]]),
    );
  const caja = [
    'tasaDescuentoPb',
    'cajaDisponibleCentimos',
    'colchonCajaCentimos',
  ];
  const esquema: z.ZodTypeAny =
    {
      alta: leasingSchema,
      compra: estudioCompraSchema,
      cancelacion: estudioCancelacionSchema,
      aprobar: null,
      rechazar: rechazarEstudioSchema,
      vincular: vincularSeguroSchema,
    }[o.accion] ?? z.object({}).strict();
  const cuerpo =
    o.accion === 'alta'
      ? tomar(
          'referencia',
          'equipoId',
          'fechaPrimeraCuota',
          'plazoMeses',
          'principalCentimos',
          'tipoInteresPb',
          'opcionCompraCentimos',
          'comisionCancelacionPb',
          'notas',
        )
      : o.accion === 'compra'
        ? tomar(
            'equipoId',
            'fecha',
            'descripcion',
            'precioContadoCentimos',
            'principalCentimos',
            'plazoMeses',
            'tipoInteresPb',
            'opcionCompraCentimos',
            'fechaPrimeraCuota',
            ...caja,
          )
        : o.accion === 'cancelacion'
          ? tomar('fecha', ...caja)
          : o.accion === 'rechazar'
            ? tomar('motivo')
            : o.accion === 'vincular'
              ? { equipoId: valores.equipoId || null }
              : {};
  const validacion = esquema.safeParse(cuerpo);
  const listos = o.accion !== 'vincular' || poliza !== null;
  const listaEquipos = (equipos.data ?? []).map((e) => ({
    id: e.id,
    nombre: e.nombre,
  }));
  const camposCaja = (
    <>
      {campo('tasaDescuentoPb', 'Rentabilidad de la caja (pb)', 'number')}
      {campo('cajaDisponibleCentimos', 'Caja disponible (céntimos)')}
      {campo('colchonCajaCentimos', 'Colchón mínimo de caja (céntimos)')}
    </>
  );
  return (
    <ModalFormulario
      titulo={titulos[o.accion]}
      texto="Confirmar"
      datos={
        permitido && listos && validacion.success
          ? {
              ...(validacion.data as Record<string, unknown>),
              // Póliza y versión fijadas al elegirla: identidad de la petición e If-Match.
              ...(o.accion === 'vincular' && poliza
                ? { polizaId: poliza.id, version: poliza.version }
                : {}),
            }
          : null
      }
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d, { onSuccess: onCerrar })}
    >
      {decide && (
        <p>
          {o.estudio.descripcion} · recomendación {o.estudio.recomendacion}
          {o.accion === 'aprobar' &&
            o.estudio.tipo === 'cancelacion' &&
            o.estudio.recomendacion === 'cancelar' &&
            '. Al aprobarlo se cancela el contrato.'}
        </p>
      )}
      {o.accion === 'cancelacion' && (
        <p>
          {o.leasing.referencia} · capital vivo a {o.leasing.fecha}:{' '}
          {o.leasing.capitalVivoCentimos} céntimos. El estudio lo recalcula a la
          fecha de cancelación.
        </p>
      )}
      {o.accion === 'alta' && (
        <>
          {campo('referencia', 'Referencia del contrato')}
          {referencia('equipoId', 'Equipo', listaEquipos)}
          {campo('fechaPrimeraCuota', 'Primera cuota', 'date')}
          {campo('plazoMeses', 'Plazo (meses)', 'number')}
          {campo('principalCentimos', 'Principal (céntimos)')}
          {campo('tipoInteresPb', 'Tipo de interés (pb)', 'number')}
          {campo('opcionCompraCentimos', 'Opción de compra (céntimos)')}
          {campo(
            'comisionCancelacionPb',
            'Comisión de cancelación (pb)',
            'number',
          )}
          {campo('notas', 'Notas')}
        </>
      )}
      {o.accion === 'compra' && (
        <>
          {referencia(
            'equipoId',
            'Equipo (opcional)',
            listaEquipos,
            'Equipo nuevo',
          )}
          {campo('fecha', 'Fecha del estudio', 'date')}
          {campo('descripcion', 'Descripción')}
          {campo('precioContadoCentimos', 'Precio al contado (céntimos)')}
          {campo('plazoMeses', 'Plazo (meses)', 'number')}
          {campo('tipoInteresPb', 'Tipo de interés (pb)', 'number')}
          {campo('opcionCompraCentimos', 'Opción de compra (céntimos)')}
          {campo('fechaPrimeraCuota', 'Primera cuota', 'date')}
          {camposCaja}
        </>
      )}
      {o.accion === 'cancelacion' && (
        <>
          {campo('fecha', 'Fecha de cancelación', 'date')}
          {camposCaja}
        </>
      )}
      {o.accion === 'rechazar' && campo('motivo', 'Motivo del rechazo')}
      {o.accion === 'vincular' && (
        <>
          <label className="block">
            Póliza
            <select
              className={selectCls}
              value={poliza?.id ?? ''}
              onChange={(e) =>
                setPoliza(polizas.find((p) => p.id === e.target.value) ?? null)
              }
            >
              <option value="">Selecciona…</option>
              {polizas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.numero}
                </option>
              ))}
            </select>
          </label>
          {referencia(
            'equipoId',
            'Equipo',
            listaEquipos,
            'Sin equipo (desligar)',
          )}
        </>
      )}
      {!permitido && (
        <p>
          {decide
            ? 'Decide otra persona con rol de aprobación.'
            : 'No tienes permiso para esta acción.'}
        </p>
      )}
    </ModalFormulario>
  );
}
