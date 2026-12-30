'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  MODOS_LIMITE,
  ROLES_APROBADOR,
  ejecutarReclamacionesSchema,
  limiteRiesgoSchema,
  rechazarLimiteSchema,
  seguroCreditoSchema,
  tieneRol,
  hoyMadrid,
  type LimiteRiesgoListaDto,
  type UserDto,
} from '@erp/shared';
import { contactsApi, riesgoClientesApi as api } from '@/lib/api';
import { centimos68 } from '@/lib/comercial';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { selectCls } from '@/components/ui';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { useCambio } from '../umbrales/comunes';

export type OperacionRiesgo =
  | { accion: 'limite' | 'seguro'; clienteId?: string }
  | { accion: 'reclamar' }
  | { accion: 'aprobar' | 'rechazar'; limite: LimiteRiesgoListaDto };

const TITULOS: Record<OperacionRiesgo['accion'], string> = {
  limite: 'Proponer límite de riesgo',
  seguro: 'Seguro de crédito',
  reclamar: 'Ejecutar reclamaciones',
  aprobar: 'Aprobar límite',
  rechazar: 'Rechazar límite',
};
const ESQUEMAS: Record<OperacionRiesgo['accion'], z.ZodTypeAny> = {
  limite: limiteRiesgoSchema,
  seguro: seguroCreditoSchema,
  reclamar: ejecutarReclamacionesSchema,
  aprobar: z.object({}).strict(),
  rechazar: rechazarLimiteSchema,
};
/** «10,15» → 1015 pb, con la misma lectura exacta que un importe. */
const pbDe = (texto: string) => {
  const c = centimos68(texto);
  return c === null ? undefined : Number(c);
};

export function FormularioRiesgo({
  o,
  usuario,
  onCerrar,
}: {
  o: OperacionRiesgo;
  usuario: UserDto;
  onCerrar: () => void;
}) {
  const { can } = usePermisos();
  const conCliente = o.accion === 'limite' || o.accion === 'seguro';
  const [clienteId, setClienteId] = useState(
    conCliente ? (o.clienteId ?? '') : '',
  );
  const [v, setV] = useState<Record<string, string>>({
    fecha: hoyMadrid(),
    modo: 'aviso',
  });
  const clientes = useQuery({
    queryKey: [
      'fase70',
      usuario.companyId,
      usuario.id,
      usuario.role,
      'contactos',
    ],
    queryFn: () => contactsApi.list('', ''),
    enabled: conCliente,
    retry: false,
  });
  const decide = o.accion === 'aprobar' || o.accion === 'rechazar';
  const permitido = decide
    ? can('cambiarEstado', 'riesgo_clientes') &&
      tieneRol(usuario.role, ROLES_APROBADOR) &&
      o.limite.creadoPor !== usuario.id
    : can('crear', 'riesgo_clientes');
  // El cliente entra en la identidad de la petición: cambiarlo es otra clave.
  const guardar = useCambio(
    async (d: { clienteId: string; cuerpo: unknown }, clave: string) => {
      if (!permitido) throw new Error('No tienes permiso para esta acción');
      switch (o.accion) {
        case 'limite':
          return api.proponerLimite(d.clienteId, d.cuerpo, clave);
        case 'seguro':
          return api.registrarSeguro(d.cuerpo, clave);
        case 'reclamar':
          return api.reclamar(d.cuerpo, clave);
        default:
          return api.decidirLimite(
            o.limite.id,
            o.limite.version,
            o.accion,
            d.cuerpo,
            clave,
          );
      }
    },
    () => 'Operación registrada',
    'fase70',
  );
  const campo = (nombre: string, etiqueta: string, type = 'text') => (
    <Campo
      etiqueta={etiqueta}
      type={type}
      valor={v[nombre] ?? ''}
      onCambio={(x) => setV((antes) => ({ ...antes, [nombre]: x }))}
    />
  );
  const cuerpo = {
    limite: {
      importeCentimos: centimos68(v.importe ?? ''),
      modo: v.modo,
      fechaRevision: v.fechaRevision,
      motivo: v.motivo,
    },
    seguro: {
      contactId: clienteId,
      aseguradora: v.aseguradora,
      poliza: v.poliza,
      coberturaCentimos: centimos68(v.importe ?? ''),
      coberturaPb: pbDe(v.porcentaje ?? ''),
      desde: v.desde,
      hasta: v.hasta,
      plazoAvisoDias: v.plazo ? Number(v.plazo) : undefined,
    },
    reclamar: { fecha: v.fecha, tipoDemoraPb: pbDe(v.porcentaje ?? '') },
    aprobar: {},
    rechazar: { motivo: v.motivo },
  }[o.accion];
  const validacion = ESQUEMAS[o.accion].safeParse(cuerpo);
  const listo = permitido && validacion.success && (!conCliente || clienteId);
  return (
    <ModalFormulario
      titulo={TITULOS[o.accion]}
      texto="Confirmar"
      datos={
        listo
          ? { clienteId, cuerpo: (validacion as { data: unknown }).data }
          : null
      }
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d, { onSuccess: onCerrar })}
    >
      {conCliente && (
        <>
          <AvisoError error={clientes.error} />
          <label className="block">
            Cliente
            <select
              className={selectCls}
              value={clienteId}
              onChange={(e) => setClienteId(e.target.value)}
            >
              <option value="">Selecciona…</option>
              {clientes.data
                ?.filter((c) => c.kind !== 'proveedor')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
      {o.accion === 'limite' && (
        <>
          {campo('importe', 'Límite (€)')}
          <label className="block">
            Modo
            <select
              className={selectCls}
              value={v.modo}
              onChange={(e) => setV((x) => ({ ...x, modo: e.target.value }))}
            >
              {MODOS_LIMITE.map((m) => (
                <option key={m} value={m}>
                  {m === 'aviso' ? 'Aviso' : 'Bloqueo'}
                </option>
              ))}
            </select>
          </label>
          {campo('fechaRevision', 'Fecha de revisión', 'date')}
          {campo('motivo', 'Motivo (mínimo 10 caracteres)')}
          <p className="text-sm">
            Lo decide otra persona. En modo bloqueo, no se podrán facturar
            certificaciones que lo superen.
          </p>
        </>
      )}
      {o.accion === 'seguro' && (
        <>
          {campo('aseguradora', 'Aseguradora')}
          {campo('poliza', 'Número de póliza')}
          {campo('importe', 'Cobertura máxima (€)')}
          {campo('porcentaje', 'Porcentaje cubierto (%)')}
          {campo('desde', 'Desde', 'date')}
          {campo('hasta', 'Hasta', 'date')}
          {campo('plazo', 'Plazo de aviso (días)', 'number')}
        </>
      )}
      {o.accion === 'reclamar' && (
        <>
          {campo('fecha', 'Fecha de reclamación', 'date')}
          {campo('porcentaje', 'Tipo legal de demora (%)')}
          <p className="text-sm">
            Genera las cartas y el scoring de ese día. No se puede deshacer ni
            repetir, y el ERP no envía las cartas al cliente.
          </p>
        </>
      )}
      {decide && (
        <p>
          {o.limite.cliente} · {eurosCentimos(o.limite.importe)} en modo{' '}
          {o.limite.modo}, con revisión el {o.limite.fechaRevision}.{' '}
          {o.limite.motivo}
        </p>
      )}
      {o.accion === 'rechazar' &&
        campo('motivo', 'Motivo del rechazo (mínimo 10 caracteres)')}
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
