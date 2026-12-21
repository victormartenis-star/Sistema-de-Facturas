'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  tieneRol,
  deterioroSchema,
  rechazarDeterioroSchema,
  revertirDeterioroSchema,
  bajaDeterioroSchema,
  gestionCobroSchema,
  previsionRetencionSchema,
  revisionActivosSchema,
  TIPOS_GESTION_COBRO,
  type UserDto,
  type DeterioroDto,
  type RetencionObraDto,
} from '@erp/shared';
import {
  calidadActivosApi as api,
  projectsApi,
  invoicesApi,
  documentsApi,
} from '@/lib/api';
import { selectCls } from '@/components/ui';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { useCambio } from '../umbrales/comunes';
import { AvisoError } from '../fiscal/comunes';

export type OperacionActivos = {
  accion:
    | 'proponer'
    | 'aprobar'
    | 'rechazar'
    | 'revertir'
    | 'baja'
    | 'gestion'
    | 'prevision'
    | 'firmar';
  expediente?: DeterioroDto;
  retencion?: RetencionObraDto;
  trimestre?: string;
};
const titulos = {
  proponer: 'Proponer deterioro',
  aprobar: 'Aprobar deterioro',
  rechazar: 'Rechazar deterioro',
  revertir: 'Revertir deterioro',
  baja: 'Dar de baja',
  gestion: 'Registrar gestión',
  prevision: 'Cambiar previsión',
  firmar: 'Firmar revisión',
};
export function FormularioActivos({
  usuario,
  operacion: o,
  onCerrar,
}: {
  usuario: UserDto;
  operacion: OperacionActivos;
  onCerrar: () => void;
}) {
  const [valores, setValores] = useState<Record<string, string>>({
    fecha: new Date().toISOString().slice(0, 10),
    tipo: o.accion === 'gestion' ? 'llamada' : 'existencias',
    cuenta: '3930',
    valorRecuperableCentimos: '0',
    cobradoCentimos: '0',
    fechaPrevista: o.retencion?.prevista ?? '',
    trimestre: o.trimestre ?? '',
  });
  const [historico, setHistorico] = useState(false);
  const [publico, setPublico] = useState(false);
  const [vinculado, setVinculado] = useState(false);
  const [documentos, setDocumentos] = useState<string[]>([]);
  const clave = (nombre: string) => [
    'fase59',
    usuario.companyId,
    usuario.id,
    usuario.role,
    nombre,
  ];
  const habilitado =
    o.accion === 'proponer' && tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const obras = useQuery({
    queryKey: clave('obras'),
    queryFn: () => projectsApi.list('', ''),
    enabled: habilitado,
    retry: false,
  });
  const facturas = useQuery({
    queryKey: clave('facturas'),
    queryFn: () => invoicesApi.list('venta', '', ''),
    enabled: habilitado && valores.tipo === 'credito',
    retry: false,
  });
  const evidencias = useQuery({
    queryKey: clave('documentos'),
    queryFn: () => documentsApi.list('', '', ''),
    enabled: habilitado,
    retry: false,
  });
  const permitido = ['proponer', 'gestion', 'prevision'].includes(o.accion)
    ? tieneRol(usuario.role, ROLES_ADMINISTRACION)
    : tieneRol(usuario.role, ROLES_APROBADOR) &&
      (!o.expediente || o.expediente.propuestoPor !== usuario.id);
  const guardar = useCambio(
    async (d: Record<string, unknown>, clave: string) => {
      if (!permitido) throw new Error('No tienes permiso para esta acción');
      switch (o.accion) {
        case 'proponer':
          return api.proponer(d, clave);
        case 'gestion':
          return api.gestion(o.expediente!.id, d, clave);
        case 'prevision':
          return api.prevision(o.retencion!.id, o.retencion!.version, d, clave);
        case 'firmar':
          return api.firmar(d, clave);
        default:
          return api.decidir(
            o.expediente!.id,
            o.expediente!.version,
            o.accion,
            d,
            clave,
          );
      }
    },
    () => 'Operación registrada',
    'fase59',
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
  const selector = (
    nombre: string,
    etiqueta: string,
    opciones: readonly string[],
  ) => (
    <label className="block">
      {etiqueta}
      <select
        className={selectCls}
        value={valores[nombre]}
        onChange={(e) =>
          setValores((v) => ({ ...v, [nombre]: e.target.value }))
        }
      >
        {opciones.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const referencia = (
    nombre: string,
    etiqueta: string,
    opciones: { id: string; nombre: string }[],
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
        <option value="">Selecciona…</option>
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
        .map((n) => [n, valores[n]]),
    );
  let cuerpo: Record<string, unknown> = {};
  let esquema: z.ZodTypeAny = z.object({}).strict();
  if (o.accion === 'proponer') {
    esquema = deterioroSchema;
    cuerpo = {
      ...tomar(
        'referencia',
        'tipo',
        'fecha',
        'motivo',
        'valorRecuperableCentimos',
      ),
      ...(valores.tipo === 'existencias'
        ? tomar('cuenta', 'projectId', 'valorContableCentimos')
        : {
            ...tomar('invoiceId'),
            deudorPublico: publico,
            deudorVinculado: vinculado,
          }),
      historico,
      documentos,
    };
  } else if (o.accion === 'gestion') {
    esquema = gestionCobroSchema;
    cuerpo = tomar(
      'fecha',
      'tipo',
      'resultado',
      'proximaAccion',
      'proximaFecha',
    );
  } else if (o.accion === 'prevision') {
    esquema = previsionRetencionSchema;
    cuerpo = {
      ...tomar('motivo'),
      fechaPrevista: valores.fechaPrevista || null,
    };
  } else if (o.accion === 'firmar') {
    esquema = revisionActivosSchema;
    cuerpo = tomar('trimestre', 'notas');
  } else if (o.accion === 'rechazar') {
    esquema = rechazarDeterioroSchema;
    cuerpo = tomar('motivo');
  } else if (o.accion === 'revertir') {
    esquema = revertirDeterioroSchema;
    cuerpo = tomar('fecha', 'motivo', 'importeCentimos', 'cobradoCentimos');
  } else if (o.accion === 'baja') {
    esquema = bajaDeterioroSchema;
    cuerpo = tomar('fecha', 'motivo');
  }
  const validacion = esquema.safeParse(cuerpo);
  return (
    <ModalFormulario
      titulo={titulos[o.accion]}
      texto="Confirmar"
      datos={
        permitido && validacion.success
          ? (validacion.data as Record<string, unknown>)
          : null
      }
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d, { onSuccess: onCerrar })}
    >
      {o.expediente && (
        <p>
          {o.expediente.referencia} · {o.expediente.fecha} ·{' '}
          {o.expediente.motivo}
        </p>
      )}
      {o.retencion && (
        <p>
          {o.retencion.factura} · {o.retencion.cliente} · Vencimiento{' '}
          {o.retencion.vencimiento}
        </p>
      )}
      {o.accion === 'proponer' && (
        <>
          <AvisoError
            error={obras.error ?? facturas.error ?? evidencias.error}
          />
          {campo('referencia', 'Referencia')}
          {selector('tipo', 'Tipo de activo', ['existencias', 'credito'])}
          {valores.tipo === 'existencias' ? (
            <>
              {selector('cuenta', 'Cuenta', ['3930', '3950'])}
              {referencia(
                'projectId',
                'Obra',
                (obras.data ?? []).map((x) => ({
                  id: x.id,
                  nombre: `${x.code} · ${x.name}`,
                })),
              )}
              {campo('valorContableCentimos', 'Valor contable (céntimos)')}
            </>
          ) : (
            <>
              {referencia(
                'invoiceId',
                'Factura de cliente',
                (facturas.data ?? [])
                  .filter((x) =>
                    ['aprobada', 'pagada', 'rectificada'].includes(x.status),
                  )
                  .map((x) => ({
                    id: x.id,
                    nombre: `${x.invoiceNumber} · ${x.contactName}`,
                  })),
              )}
              <label className="block">
                <input
                  type="checkbox"
                  checked={publico}
                  onChange={(e) => setPublico(e.target.checked)}
                />{' '}
                Deudor público
              </label>
              <label className="block">
                <input
                  type="checkbox"
                  checked={vinculado}
                  onChange={(e) => setVinculado(e.target.checked)}
                />{' '}
                Deudor vinculado
              </label>
            </>
          )}
          {campo('valorRecuperableCentimos', 'Valor recuperable (céntimos)')}
          <label className="block">
            <input
              type="checkbox"
              checked={historico}
              onChange={(e) => setHistorico(e.target.checked)}
            />{' '}
            Saldo histórico ya contabilizado
          </label>
          <fieldset>
            <legend>Documentos de evidencia (máximo 20)</legend>
            {evidencias.data?.map((x) => (
              <label key={x.id} className="block">
                <input
                  type="checkbox"
                  checked={documentos.includes(x.id)}
                  onChange={(e) =>
                    setDocumentos((actual) =>
                      e.target.checked
                        ? [...actual, x.id]
                        : actual.filter((id) => id !== x.id),
                    )
                  }
                />{' '}
                {x.fileName}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {['proponer', 'revertir', 'baja', 'gestion'].includes(o.accion) &&
        campo('fecha', 'Fecha', 'date')}
      {['proponer', 'rechazar', 'revertir', 'baja', 'prevision'].includes(
        o.accion,
      ) && campo('motivo', 'Motivo')}
      {o.accion === 'revertir' && (
        <>
          {campo('importeCentimos', 'Deterioro a revertir (céntimos)')}
          {o.expediente?.tipo === 'credito' &&
            campo('cobradoCentimos', 'Crédito cobrado (céntimos)')}
        </>
      )}
      {o.accion === 'gestion' && (
        <>
          {selector('tipo', 'Tipo de gestión', TIPOS_GESTION_COBRO)}
          {campo('resultado', 'Resultado')}
          {campo('proximaAccion', 'Próxima acción')}
          {campo('proximaFecha', 'Próxima fecha', 'date')}
        </>
      )}
      {o.accion === 'prevision' && (
        <>
          {campo('fechaPrevista', 'Liberación prevista', 'date')}
          <p>Deja la fecha vacía para recuperar la previsión calculada.</p>
        </>
      )}
      {o.accion === 'firmar' && (
        <>
          <p>Se congelará la revisión de {o.trimestre} con sus alertas.</p>
          {campo('notas', 'Notas de revisión')}
        </>
      )}
      {o.accion === 'aprobar' && (
        <p>Confirma la aprobación del expediente y su efecto contable.</p>
      )}
      {o.accion === 'baja' && (
        <p>
          La baja es definitiva. No genera la factura rectificativa del IVA.
        </p>
      )}
      {!validacion.success && (
        <p role="status" className="text-sm text-slate-600">
          {validacion.error.issues[0]?.code === 'custom'
            ? validacion.error.issues[0].message
            : 'Completa los campos obligatorios. Usa céntimos enteros y un motivo de al menos diez caracteres cuando corresponda.'}
        </p>
      )}
    </ModalFormulario>
  );
}
