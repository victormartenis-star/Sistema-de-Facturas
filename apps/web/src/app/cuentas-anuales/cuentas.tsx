'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  NOTAS_CUENTAS,
  abrirCuentasSchema,
  aprobarCuentasSchema,
  depositarCuentasSchema,
  formularCuentasSchema,
  hoyMadrid,
  type AbrirCuentasInput,
  type CuentaAnualDto,
  type CuentasFormuladasDto,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { EstadosCuentas } from '@/components/estados-cuentas';
import { SelectorDocumento } from '@/components/selector-documento';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { cuentasAnualesApi, type PasoCuentas } from '@/lib/api';
import {
  AVISOS_CUENTAS,
  ESTADOS_CUENTAS,
  IMPEDIMENTOS,
} from '@/lib/cuentas-auditoria';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, celda, formCls, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Campo, ModalFormulario, useCambio64, type Props64 } from './comunes';
import { Firmas, useFirmas } from './firmas';

const TITULO_NOTA = new Map<string, string>(NOTAS_CUENTAS);

export const useCuentas = ({ ejercicio, usuario }: Props64) =>
  useQuery({
    queryKey: ['fase64', 'cuentas', usuario.id, ejercicio],
    queryFn: () => cuentasAnualesApi.consultar(ejercicio),
    retry: false,
  });

export function Cuentas(p: Props64) {
  const q = useCuentas(p);
  const [paso, setPaso] = useState<{
    accion: PasoCuentas['accion'];
    c: CuentaAnualDto;
  } | null>(null);
  const cambiar = useCambio64(
    ({ version, ...d }: PasoCuentas & { version: number }, clave) =>
      cuentasAnualesApi.avanzar(p.ejercicio, d, version, clave),
    (d) => {
      setPaso(null);
      return {
        descartar: 'Borrador descartado',
        formular: 'Cuentas formuladas',
        aprobar: 'Cuentas aprobadas',
        depositar: 'Depósito registrado',
      }[d.accion];
    },
  );
  const { can } = usePermisos();
  const administra = can('cambiarEstado', 'contabilidad');
  const dirige = can('cambiarEstado', 'cierre_ejercicio');
  const boton = (
    c: CuentaAnualDto,
    accion: PasoCuentas['accion'],
    texto: string,
    bloqueado = false,
  ) => (
    <button
      type="button"
      className={`${accion === 'descartar' ? btnGhostCls : btnPrimaryCls} disabled:opacity-50`}
      disabled={bloqueado}
      onClick={() => setPaso({ c, accion })}
    >
      {texto}
    </button>
  );
  const enviar = (d: PasoCuentas) =>
    cambiar.mutate({ ...d, version: paso!.c.version });
  const modal = { ocupado: cambiar.isPending, onCerrar: () => setPaso(null) };
  if (!q.data)
    return q.isLoading ? (
      <TableSkeleton rows={4} />
    ) : (
      <AvisoError error={q.error} />
    );
  const { borrador, formulada, ediciones } = q.data;
  return (
    <>
      {/* Lo ya leído sigue a la vista si falla un refresco, pero se avisa. */}
      <AvisoError error={q.error} />
      <Ediciones ediciones={ediciones} ejercicio={p.ejercicio} />
      {borrador && (
        <section aria-label="Borrador" className={formCls}>
          <h2 className="font-semibold">
            Borrador de la edición {borrador.edicion}, modelo {borrador.modelo}
          </h2>
          <Revision borrador={borrador} />
          <div className="flex flex-wrap gap-2">
            {dirige &&
              boton(
                borrador,
                'formular',
                'Formular',
                borrador.impedimentos.length > 0,
              )}
            {administra && boton(borrador, 'descartar', 'Descartar borrador')}
          </div>
          <details>
            <summary className="cursor-pointer font-medium">
              Estados contables del borrador
            </summary>
            <EstadosCuentas c={borrador.estados} />
          </details>
        </section>
      )}
      {!borrador &&
        administra &&
        (!formulada || formulada.estado === 'formulada') && (
          <Abrir {...p} propuesto={q.data.modeloPropuesto} />
        )}
      {formulada && (
        <section aria-label="Cuentas formuladas" className={formCls}>
          <h2 className="font-semibold">
            Cuentas de la edición {formulada.edicion}, modelo {formulada.modelo}
          </h2>
          <p className="text-xs break-all text-slate-600">
            Huella SHA-256: {formulada.huella}{' '}
            {formulada.integra ? '(comprobada)' : ''}
          </p>
          {!formulada.integra && (
            <p role="alert" className="text-red-800">
              El contenido no coincide con su huella: no lo uses y avisa a
              administración.
            </p>
          )}
          {!formulada.vigente && (
            <p role="alert" className="text-red-800">
              El ejercicio se reabrió después de formular: hay que formular de
              nuevo.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {formulada.estado === 'formulada' &&
              dirige &&
              (formulada.formulacion?.por === p.usuario.id ? (
                <span className="text-slate-600">
                  Las aprueba otra persona de dirección.
                </span>
              ) : (
                boton(formulada, 'aprobar', 'Aprobar', !formulada.vigente)
              ))}
            {formulada.estado === 'aprobada' &&
              administra &&
              boton(formulada, 'depositar', 'Registrar depósito')}
          </div>
          {p.usuario.role !== 'auditor' && (
            <Firmas cuentas={formulada} usuario={p.usuario} />
          )}
          <EstadosCuentas c={formulada.contenido.estados} />
        </section>
      )}
      {paso?.accion === 'descartar' && (
        <DecisionModal
          titulo="Descartar borrador"
          descripcion="Los textos de este borrador no pasan al siguiente."
          pideMotivo
          onConfirmar={(motivo) =>
            enviar({ accion: 'descartar', motivo: motivo! })
          }
          {...modal}
        />
      )}
      {paso?.accion === 'formular' && (
        <Formular {...p} {...modal} onEnviar={enviar} />
      )}
      {paso?.accion === 'aprobar' && (
        <Aprobar {...p} {...modal} cuentas={paso.c} onEnviar={enviar} />
      )}
      {paso?.accion === 'depositar' && (
        <Depositar {...p} {...modal} onEnviar={enviar} />
      )}
    </>
  );
}

function Ediciones({
  ediciones,
  ejercicio,
}: {
  ediciones: CuentaAnualDto[];
  ejercicio: number;
}) {
  return (
    <Tabla
      nombre={`Ediciones de ${ejercicio}`}
      columnas={[
        'Edición',
        'Modelo',
        'Estado',
        'Formulación',
        'Aprobación',
        'Depósito',
      ]}
    >
      {ediciones.map((c) => (
        <tr key={c.id} data-testid={`edicion-${c.edicion}`}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {c.edicion}
          </th>
          <td className={celda}>
            {c.modelo}
            {c.motivoModelo && (
              <span className="block text-xs text-slate-600">
                {c.motivoModelo}
              </span>
            )}
          </td>
          <td className={celda}>
            <Etiqueta {...ESTADOS_CUENTAS[c.estado]} />
            {c.motivo && (
              <span className="block text-xs text-slate-600">{c.motivo}</span>
            )}
          </td>
          <td className={celda}>{c.formulacion?.fecha ?? '—'}</td>
          <td className={celda}>{c.aprobacion?.fecha ?? '—'}</td>
          <td className={celda}>
            {c.deposito ? `${c.deposito.fecha}, ${c.deposito.referencia}` : '—'}
          </td>
        </tr>
      ))}
      {ediciones.length === 0 && (
        <SinFilas columnas={6} texto="Todavía no hay cuentas anuales." />
      )}
    </Tabla>
  );
}

function Revision({
  borrador: { impedimentos, avisos },
}: {
  borrador: NonNullable<CuentasFormuladasDto['borrador']>;
}) {
  return (
    <ul className="space-y-1">
      {impedimentos.map((i) => (
        <li key={i.codigo} data-testid={`impedimento-${i.codigo}`}>
          <Etiqueta
            texto="Impide formular"
            clase="mr-2 bg-red-100 text-red-800"
          />
          {IMPEDIMENTOS[i.codigo]}{' '}
          {i.notas?.map((n) => TITULO_NOTA.get(n)).join(', ')}
        </li>
      ))}
      {avisos.map((a) => (
        <li key={a}>
          <Etiqueta texto="Revisar" clase="mr-2 bg-amber-100 text-amber-800" />
          {AVISOS_CUENTAS[a] ?? a}
        </li>
      ))}
      {impedimentos.length === 0 && <li>Se pueden formular.</li>}
    </ul>
  );
}

function Abrir({
  ejercicio,
  propuesto,
}: Props64 & { propuesto: CuentasFormuladasDto['modeloPropuesto'] }) {
  const [modelo, setModelo] = useState<string>(propuesto ?? '');
  const [motivo, setMotivo] = useState('');
  const pideMotivo = modelo !== propuesto;
  const datos = abrirCuentasSchema.safeParse({
    modelo,
    // Un motivo vacío no pasa el contrato: así no se puede omitir.
    ...(pideMotivo && { motivo }),
  });
  const abrir = useCambio64(
    (d: AbrirCuentasInput, clave) =>
      cuentasAnualesApi.abrir(ejercicio, d, clave),
    () => 'Borrador abierto',
  );
  return (
    <form
      aria-label="Abrir borrador"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !abrir.isPending) abrir.mutate(datos.data);
      }}
    >
      <p>
        {propuesto
          ? `Según los umbrales legales corresponde el modelo ${propuesto}.`
          : 'Los umbrales legales no permiten saber el modelo: faltan datos o límites.'}
      </p>
      <label className="block">
        <span className={labelCls}>Modelo</span>
        <select
          className={fieldCls}
          value={modelo}
          onChange={(e) => setModelo(e.target.value)}
        >
          <option value="">Sin elegir</option>
          <option value="normal">Normal</option>
          <option value="abreviado" disabled={propuesto === 'normal'}>
            Abreviado
          </option>
        </select>
      </label>
      {pideMotivo && (
        <Campo
          etiqueta="Motivo de elegir ese modelo"
          valor={motivo}
          onCambio={setMotivo}
        />
      )}
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!datos.success || abrir.isPending}
      >
        Abrir borrador
      </button>
    </form>
  );
}

type PasoModal = Props64 & {
  ocupado: boolean;
  onCerrar: () => void;
  onEnviar: (d: PasoCuentas) => void;
};

function Formular({ ejercicio, ocupado, onCerrar, onEnviar }: PasoModal) {
  const [fecha, setFecha] = useState('');
  const r = formularCuentasSchema.safeParse({ fecha });
  return (
    <ModalFormulario
      titulo={`Formular las cuentas de ${ejercicio}`}
      texto="Formular"
      datos={r.data}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={(d) => onEnviar({ accion: 'formular', ...d })}
    >
      <p className="text-sm text-gray-600">
        El contenido queda congelado con su huella. Para cambiarlo habrá que
        formular otra edición.
      </p>
      <Campo
        etiqueta="Fecha de formulación"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}

function Aprobar({
  cuentas,
  usuario,
  ocupado,
  onCerrar,
  onEnviar,
}: PasoModal & { cuentas: CuentaAnualDto }) {
  const [fecha, setFecha] = useState('');
  const [documentoId, setDocumento] = useState('');
  const firmas = useFirmas(cuentas.id, usuario.id);
  const firma = firmas.data?.find((f) => f.estado === 'completada');
  const r = aprobarCuentasSchema.safeParse({
    fecha,
    documentoId,
    firmaId: firma?.id,
  });
  return (
    <ModalFormulario
      titulo="Aprobar las cuentas anuales"
      texto="Aprobar"
      datos={r.data}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={(d) => onEnviar({ accion: 'aprobar', ...d })}
    >
      <p className="text-sm text-gray-600">
        Adjunta la decisión del socio único o el acta de la junta. Después el
        ejercicio ya no se puede reabrir.
      </p>
      <AvisoError error={firmas.error} />
      {firmas.data && !firma && (
        <p role="alert" className="text-sm text-red-800">
          Falta la firma completa de los administradores en esta edición.
        </p>
      )}
      <SelectorDocumento usuarioId={usuario.id} onCambio={setDocumento} />
      <Campo
        etiqueta="Fecha de aprobación"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}

function Depositar({ usuario, ocupado, onCerrar, onEnviar }: PasoModal) {
  const [fecha, setFecha] = useState('');
  const [documentoId, setDocumento] = useState('');
  const [referencia, setReferencia] = useState('');
  const r = depositarCuentasSchema.safeParse({
    fecha,
    documentoId,
    referencia,
  });
  return (
    <ModalFormulario
      titulo="Registrar el depósito"
      texto="Registrar depósito"
      datos={r.data}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={(d) => onEnviar({ accion: 'depositar', ...d })}
    >
      <p className="text-sm text-gray-600">
        Anota un depósito ya hecho en el Registro Mercantil, con su
        justificante. El ERP no presenta nada.
      </p>
      <SelectorDocumento usuarioId={usuario.id} onCambio={setDocumento} />
      <Campo
        etiqueta="Fecha del depósito"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
      <Campo
        etiqueta="Referencia"
        valor={referencia}
        onCambio={setReferencia}
      />
    </ModalFormulario>
  );
}
