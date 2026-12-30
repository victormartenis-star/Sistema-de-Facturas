'use client';

import { useState } from 'react';
import { z } from 'zod';
import {
  METRICAS_COVENANT,
  ROLES_APROBADOR,
  TIPOS_COLOCACION,
  TIPOS_POSICION_INFORMADA,
  actualizarPosicionSchema,
  cancelarPosicionSchema,
  cierreFinancieroSchema,
  colocacionSchema,
  covenantSchema,
  evaluarCovenantsSchema,
  importarCirbeSchema,
  liquidarColocacionSchema,
  motivoBancosSchema,
  posicionBancariaSchema,
  tieneRol,
  hoyMadrid,
  type ColocacionDto,
  type CovenantListaDto,
  type MetricaCovenant,
  type PosicionPoolDto,
  type UserDto,
} from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import {
  METRICA,
  TIPO_COLOCACION,
  TIPO_POSICION,
  lineasCirbe,
  mesAnterior,
  pbDe,
  umbralDe,
  unidadDe,
  valorCovenant,
} from '@/lib/bancos';
import { centimos68, importe68 } from '@/lib/comercial';
import { pctBps } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { fieldCls, selectCls } from '@/components/ui';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { useCambio } from '../umbrales/comunes';

export type OperacionBancos =
  | { accion: 'posicion' | 'covenant' | 'evaluar' | 'cirbe' | 'colocacion' }
  | {
      accion: 'enlazar' | 'actualizar' | 'cancelar';
      posicion: PosicionPoolDto;
    }
  | { accion: 'baja'; covenant: CovenantListaDto }
  | { accion: 'cierre'; fecha: string; apuntes: number }
  | {
      accion: 'aprobar' | 'rechazar' | 'liquidar' | 'anular';
      colocacion: ColocacionDto;
    };
type Accion = OperacionBancos['accion'];

const TITULOS: Record<Accion, string> = {
  posicion: 'Registrar posición bancaria',
  enlazar: 'Añadir comisiones a la posición',
  actualizar: 'Actualizar posición',
  cancelar: 'Cancelar posición',
  covenant: 'Registrar covenant',
  evaluar: 'Evaluar covenants',
  baja: 'Dar de baja el covenant',
  cirbe: 'Importar CIRBE',
  cierre: 'Contabilizar cierre financiero',
  colocacion: 'Proponer colocación',
  aprobar: 'Aprobar colocación',
  rechazar: 'Rechazar colocación',
  liquidar: 'Liquidar colocación',
  anular: 'Anular colocación',
};
const ESQUEMAS: Record<Accion, z.ZodTypeAny> = {
  posicion: posicionBancariaSchema,
  enlazar: posicionBancariaSchema,
  actualizar: actualizarPosicionSchema,
  cancelar: cancelarPosicionSchema,
  covenant: covenantSchema,
  evaluar: evaluarCovenantsSchema,
  baja: motivoBancosSchema,
  cirbe: importarCirbeSchema,
  cierre: cierreFinancieroSchema,
  colocacion: colocacionSchema,
  aprobar: z.object({}).strict(),
  rechazar: motivoBancosSchema,
  liquidar: liquidarColocacionSchema,
  anular: motivoBancosSchema,
};
const INFORMADAS: readonly string[] = TIPOS_POSICION_INFORMADA;
/** Campo escrito pero ilegible: no se confunde con uno vacío. */
const opcional = <T,>(texto: string | undefined, leer: (t: string) => T) =>
  texto?.trim() ? (leer(texto) ?? null) : undefined;

export function FormularioBancos({
  o,
  usuario,
  onCerrar,
}: {
  o: OperacionBancos;
  usuario: UserDto;
  onCerrar: () => void;
}) {
  const { can } = usePermisos();
  const [v, setV] = useState<Record<string, string>>(() => ({
    fecha: hoyMadrid(),
    mes: mesAnterior(hoyMadrid()),
    tipo: o.accion === 'colocacion' ? 'deposito' : 'prestamo',
    metrica: 'dfn_ebitda',
    ...(o.accion === 'enlazar' && { referencia: o.posicion.referencia }),
  }));
  const decide =
    o.accion === 'aprobar' || o.accion === 'rechazar' || o.accion === 'anular';
  const permitido = decide
    ? can('cambiarEstado', 'financiacion_bancaria') &&
      tieneRol(usuario.role, ROLES_APROBADOR) &&
      (o.accion === 'anular' || o.colocacion.propuestaPor !== usuario.id)
    : can('crear', 'financiacion_bancaria');
  const guardar = useCambio(
    async (d: unknown, clave: string): Promise<unknown> => {
      if (!permitido) throw new Error('No tienes permiso para esta acción');
      switch (o.accion) {
        case 'posicion':
        case 'enlazar':
          return api.crearPosicion(d, clave);
        case 'actualizar':
        case 'cancelar': {
          const { posicionId, version } = o.posicion;
          return o.accion === 'actualizar'
            ? api.actualizarPosicion(posicionId!, version!, d, clave)
            : api.cancelarPosicion(posicionId!, version!, d, clave);
        }
        case 'covenant':
          return api.crearCovenant(d, clave);
        case 'evaluar':
          return api.evaluarCovenants(d, clave);
        case 'baja':
          return api.bajaCovenant(o.covenant.id, o.covenant.version, d, clave);
        case 'cirbe':
          return api.importarCirbe(d, clave);
        case 'cierre':
          return api.cerrar(d, clave);
        case 'colocacion':
          return api.proponerColocacion(d, clave);
        default:
          return api.decidirColocacion(
            o.colocacion.id,
            o.colocacion.version,
            o.accion,
            d,
            clave,
          );
      }
    },
    () => 'Operación registrada',
    'fase71',
  );
  const campo = (nombre: string, etiqueta: string, type = 'text') => (
    <Campo
      etiqueta={etiqueta}
      type={type}
      valor={v[nombre] ?? ''}
      onCambio={(x) => setV((antes) => ({ ...antes, [nombre]: x }))}
    />
  );
  const lista = (
    nombre: string,
    etiqueta: string,
    opciones: readonly (readonly [string, string])[],
  ) => (
    <label className="block">
      {etiqueta}
      <select
        className={selectCls}
        value={v[nombre]}
        onChange={(e) => setV((x) => ({ ...x, [nombre]: e.target.value }))}
      >
        {opciones.map(([valor, texto]) => (
          <option key={valor} value={valor}>
            {texto}
          </option>
        ))}
      </select>
    </label>
  );

  const tipo =
    o.accion === 'actualizar' || o.accion === 'enlazar'
      ? o.posicion.tipo
      : v.tipo!;
  const informada = INFORMADAS.includes(tipo);
  const comisiones = {
    codigoEntidad: v.codigo?.trim() || undefined,
    comisionAperturaPb: opcional(v.apertura, pbDe),
    gastosEstudioCentimos: opcional(v.estudio, centimos68),
    ...(tipo !== 'prestamo' && {
      comisionNoDisposicionPb: opcional(v.noDisposicion, pbDe),
    }),
  };
  const linea = {
    limiteCentimos: opcional(v.limite, centimos68),
    dispuestoCentimos: opcional(v.dispuesto, centimos68),
    fechaDispuesto: v.fechaDispuesto || undefined,
    tipoInteresPb: opcional(v.interes, pbDe),
    fechaVencimiento: v.vencimiento || undefined,
  };
  const metrica = v.metrica as MetricaCovenant;
  const cuerpo = (): unknown => {
    switch (o.accion) {
      case 'posicion':
        return {
          tipo,
          referencia: v.referencia,
          entidad: v.entidad,
          fechaInicio: v.inicio,
          ...comisiones,
          ...(tipo === 'prestamo'
            ? {
                principalCentimos: centimos68(v.principal ?? ''),
                tipoInteresPb: pbDe(v.interes),
                plazoMeses: Number(v.plazo),
                fechaPrimeraCuota: v.primeraCuota,
              }
            : linea),
        };
      case 'enlazar':
        return {
          tipo,
          origenId: o.posicion.origenId,
          referencia: v.referencia,
          entidad: v.entidad?.trim() || undefined,
          ...comisiones,
        };
      case 'actualizar': {
        // Solo lo escrito: un campo vacío no cambia nada.
        const d = { ...comisiones, ...(informada && linea) };
        return Object.fromEntries(
          Object.entries(d).filter(([, x]) => x !== undefined),
        );
      }
      case 'cancelar':
        return { fecha: v.fecha, motivo: v.motivo };
      case 'covenant':
        return {
          nombre: v.nombre,
          entidad: v.entidad,
          metrica,
          umbral: umbralDe(metrica, v.umbral ?? ''),
          ...(metrica === 'dfn_ebitda' && {
            ebitdaRecurrente: v.recurrente === 'si',
          }),
          fechaInicio: v.inicio,
          fechaFin: v.fin || undefined,
        };
      case 'evaluar': {
        const [a, m] = v.mes!.split('-');
        return { ejercicio: Number(a), mes: Number(m) };
      }
      case 'cirbe':
        return {
          fecha: v.fecha,
          fichero: v.fichero?.trim() || undefined,
          toleranciaCentimos: opcional(v.tolerancia, centimos68),
          lineas: lineasCirbe(v.lineas ?? ''),
        };
      case 'cierre':
        return { fecha: o.fecha };
      case 'colocacion':
        return {
          referencia: v.referencia,
          tipo,
          entidad: v.entidad,
          principalCentimos: centimos68(v.principal ?? ''),
          tipoInteresPb: pbDe(v.interes),
          fechaInicio: v.inicio,
          fechaVencimiento: v.vencimiento,
          notas: v.notas?.trim() || undefined,
        };
      case 'aprobar':
        return {};
      case 'liquidar':
        return {
          fecha: v.fecha,
          interesesCentimos: centimos68(v.intereses ?? ''),
          retencionCentimos: centimos68(v.retencion ?? ''),
        };
      default:
        return { motivo: v.motivo };
    }
  };
  const validacion = ESQUEMAS[o.accion].safeParse(cuerpo());
  const camposComisiones = (
    <>
      {campo('codigo', 'Código Banco de España (opcional)')}
      {campo('apertura', 'Comisión de apertura (%, opcional)')}
      {campo('estudio', 'Gastos de estudio (€, opcional)')}
      {tipo !== 'prestamo' &&
        campo('noDisposicion', 'Comisión de no disposición (%, opcional)')}
    </>
  );
  const camposLinea = (
    <>
      {campo('limite', 'Límite (€)')}
      {campo('dispuesto', 'Dispuesto (€)')}
      {campo('fechaDispuesto', 'Fecha del dispuesto', 'date')}
      {campo('interes', 'Tipo de interés (%)')}
      {campo('vencimiento', 'Vencimiento', 'date')}
    </>
  );
  return (
    <ModalFormulario
      titulo={TITULOS[o.accion]}
      texto="Confirmar"
      datos={
        // Un objeto: «{}» (aprobar) también es una petición válida.
        permitido && validacion.success
          ? { cuerpo: (validacion as { data: unknown }).data }
          : null
      }
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d.cuerpo, { onSuccess: onCerrar })}
    >
      {o.accion === 'posicion' && (
        <>
          {lista(
            'tipo',
            'Tipo',
            (['prestamo', ...TIPOS_POSICION_INFORMADA] as const).map((t) => [
              t,
              TIPO_POSICION[t],
            ]),
          )}
          {campo('referencia', 'Referencia')}
          {campo('entidad', 'Entidad')}
          {campo('inicio', 'Fecha de inicio', 'date')}
          {tipo === 'prestamo' ? (
            <>
              {campo('principal', 'Principal (€)')}
              {campo('interes', 'Tipo de interés (%)')}
              {campo('plazo', 'Plazo (meses)', 'number')}
              {campo('primeraCuota', 'Primera cuota (hasta el día 28)', 'date')}
            </>
          ) : (
            camposLinea
          )}
          {camposComisiones}
          <p className="text-sm">
            No contabiliza nada: el alta de la deuda y el pago de las cuotas se
            asientan en el diario. Las pólizas, los leasing y las líneas de
            avales ya registrados salen solos en el pool.
          </p>
        </>
      )}
      {o.accion === 'enlazar' && (
        <>
          {campo('referencia', 'Referencia')}
          {tipo === 'leasing' &&
            campo('entidad', 'Entidad (solo si falta en el contrato)')}
          {camposComisiones}
        </>
      )}
      {o.accion === 'actualizar' && (
        <>
          <p>
            {o.posicion.referencia} · {o.posicion.entidad}. Rellena solo lo que
            cambia.
          </p>
          {informada && camposLinea}
          {camposComisiones}
        </>
      )}
      {o.accion === 'cancelar' && (
        <>
          <p>
            {o.posicion.referencia} · {o.posicion.entidad}. No se puede
            reactivar.
          </p>
          {campo('fecha', 'Fecha de cancelación', 'date')}
        </>
      )}
      {o.accion === 'covenant' && (
        <>
          {campo('nombre', 'Nombre')}
          {campo('entidad', 'Entidad')}
          {lista(
            'metrica',
            'Métrica',
            METRICAS_COVENANT.map((m) => [m, METRICA[m]]),
          )}
          {campo('umbral', `Umbral (${unidadDe(metrica)})`)}
          {metrica === 'dfn_ebitda' &&
            lista('recurrente', 'EBITDA', [
              ['no', 'Contable'],
              ['si', 'Recurrente'],
            ])}
          {campo('inicio', 'Desde', 'date')}
          {campo('fin', 'Hasta (opcional)', 'date')}
        </>
      )}
      {o.accion === 'evaluar' && (
        <>
          {campo('mes', 'Mes (AAAA-MM)', 'month')}
          <p className="text-sm">
            Guarda una prueba nueva por covenant. Las pruebas no se pueden
            cambiar.
          </p>
        </>
      )}
      {o.accion === 'baja' && (
        <p>
          {o.covenant.nombre} · {o.covenant.entidad} · umbral{' '}
          {valorCovenant(o.covenant.metrica, o.covenant.umbral)}. Sus pruebas se
          conservan.
        </p>
      )}
      {o.accion === 'cirbe' && (
        <>
          {campo('fecha', 'Fecha del informe', 'date')}
          {campo('fichero', 'Nombre del fichero (opcional)')}
          {campo('tolerancia', 'Diferencia admitida (€, opcional)')}
          <label className="block">
            Líneas del informe
            <textarea
              className={fieldCls}
              rows={6}
              placeholder="Banco Ejemplo;1234;financiero;10.000,00;5.000,00"
              value={v.lineas ?? ''}
              onChange={(e) => setV((x) => ({ ...x, lineas: e.target.value }))}
            />
          </label>
          <p className="text-sm">
            Una por renglón: entidad;código;financiero o
            avales;dispuesto;disponible. El código puede ir vacío. El informe no
            se puede cambiar después.
          </p>
        </>
      )}
      {o.accion === 'cierre' && (
        <p>
          Se contabilizan {o.apuntes} apuntes con fecha {o.fecha}. Repetirlo no
          los duplica.
        </p>
      )}
      {o.accion === 'colocacion' && (
        <>
          {campo('referencia', 'Referencia')}
          {lista(
            'tipo',
            'Tipo',
            TIPOS_COLOCACION.map((t) => [t, TIPO_COLOCACION[t]]),
          )}
          {campo('entidad', 'Entidad')}
          {campo('principal', 'Principal (€)')}
          {campo('interes', 'Tipo de interés (%)')}
          {campo('inicio', 'Fecha de inicio', 'date')}
          {campo('vencimiento', 'Vencimiento', 'date')}
          {campo('notas', 'Notas (opcional)')}
          <p className="text-sm">
            La decide otra persona. Al aprobarla se contabiliza contra bancos.
          </p>
        </>
      )}
      {'colocacion' in o && (
        <p>
          {o.colocacion.referencia} · {o.colocacion.entidad} ·{' '}
          {importe68(o.colocacion.principalCentimos)} al{' '}
          {pctBps(o.colocacion.tipoInteresPb)}, de {o.colocacion.fechaInicio} a{' '}
          {o.colocacion.fechaVencimiento}.
        </p>
      )}
      {o.accion === 'liquidar' && (
        <>
          {campo('fecha', 'Fecha de cobro', 'date')}
          {campo('intereses', 'Intereses brutos (€)')}
          {campo('retencion', 'Retención (€)')}
          <p className="text-sm">No se puede deshacer.</p>
        </>
      )}
      {['cancelar', 'baja', 'rechazar', 'anular'].includes(o.accion) &&
        campo('motivo', 'Motivo (mínimo 10 caracteres)')}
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
