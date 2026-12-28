'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  crearAccesoAuditorSchema,
  hoyMadrid,
  type AccesoAuditorDto,
  type CrearAccesoAuditorInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { auditoriaExternaApi, usersApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import {
  Campo,
  ModalFormulario,
  useCambio64,
  type Props64,
} from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

/** Qué ejercicios puede ver cada auditor y hasta cuándo. */
export function Accesos({ ejercicio, usuario }: Props64) {
  const { can } = usePermisos();
  const [dando, setDando] = useState(false);
  const [revocando, setRevocando] = useState<AccesoAuditorDto | null>(null);
  const q = useQuery({
    queryKey: ['fase64', 'accesos', usuario.id],
    queryFn: () => auditoriaExternaApi.accesos(),
    retry: false,
  });
  const usuarios = useQuery({
    queryKey: ['fase64', 'auditores', usuario.id],
    queryFn: async () =>
      (await usersApi.list()).filter((u) => u.role === 'auditor'),
    retry: false,
  });
  const revocar = useCambio64(
    (d: { a: AccesoAuditorDto; motivo: string }, clave) =>
      auditoriaExternaApi.revocarAcceso(d.a.id, d.motivo, d.a.version, clave),
    () => {
      setRevocando(null);
      return 'Acceso revocado';
    },
  );
  const nombre = (id: string) =>
    usuarios.data?.find((u) => u.id === id)?.fullName ?? '—';
  const gestiona = can('cambiarEstado', 'cierre_ejercicio');
  const situacion = (a: AccesoAuditorDto) =>
    a.revocado
      ? `Revocado: ${a.revocado.motivo}`
      : a.hasta < hoyMadrid()
        ? 'Caducado'
        : 'Vigente';
  return (
    <>
      <p className="text-sm text-slate-600">
        Un auditor solo ve los ejercicios que figuran aquí, hasta su fecha. Su
        usuario se crea en Configuración con el rol de auditor.
      </p>
      {gestiona && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setDando(true)}
        >
          Dar acceso a {ejercicio}
        </button>
      )}
      <AvisoError error={q.error ?? usuarios.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Accesos de auditores"
          columnas={['Auditor', 'Ejercicio', 'Hasta', 'Situación', 'Acciones']}
        >
          {q.data.accesos.map((a) => (
            <tr key={a.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {nombre(a.usuarioId)}
              </th>
              <td className={celda}>{a.ejercicio}</td>
              <td className={celda}>{a.hasta}</td>
              <td className={celda}>{situacion(a)}</td>
              <td className={celda}>
                {gestiona && !a.revocado && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    aria-label={`Revocar el acceso de ${nombre(a.usuarioId)} a ${a.ejercicio}`}
                    onClick={() => setRevocando(a)}
                  >
                    Revocar
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.accesos.length === 0 && (
            <SinFilas columnas={5} texto="Ningún auditor tiene acceso." />
          )}
        </Tabla>
      )}
      {dando && (
        <Dar
          ejercicio={ejercicio}
          auditores={(usuarios.data ?? []).filter((u) => u.isActive)}
          onCerrar={() => setDando(false)}
        />
      )}
      {revocando && (
        <DecisionModal
          titulo="Revocar el acceso"
          descripcion={`${nombre(revocando.usuarioId)} deja de ver ${revocando.ejercicio} en el momento.`}
          pideMotivo
          ocupado={revocar.isPending}
          onConfirmar={(motivo) =>
            revocar.mutate({ a: revocando, motivo: motivo! })
          }
          onCerrar={() => setRevocando(null)}
        />
      )}
    </>
  );
}

function Dar({
  ejercicio,
  auditores,
  onCerrar,
}: {
  ejercicio: number;
  auditores: { id: string; fullName: string }[];
  onCerrar: () => void;
}) {
  const [usuarioId, setUsuario] = useState('');
  const [hasta, setHasta] = useState('');
  const r = crearAccesoAuditorSchema.safeParse({ usuarioId, ejercicio, hasta });
  const dar = useCambio64(
    (d: CrearAccesoAuditorInput, clave) =>
      auditoriaExternaApi.darAcceso(d, clave),
    () => {
      onCerrar();
      return 'Acceso dado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Acceso al ejercicio ${ejercicio}`}
      texto="Dar acceso"
      datos={r.data}
      ocupado={dar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => dar.mutate(d)}
    >
      <label className="block">
        <span className={labelCls}>Auditor</span>
        <select
          className={fieldCls}
          value={usuarioId}
          onChange={(e) => setUsuario(e.target.value)}
        >
          <option value="">Sin elegir</option>
          {auditores.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName}
            </option>
          ))}
        </select>
      </label>
      <Campo
        etiqueta="Hasta qué día"
        type="date"
        valor={hasta}
        onCambio={setHasta}
      />
    </ModalFormulario>
  );
}
