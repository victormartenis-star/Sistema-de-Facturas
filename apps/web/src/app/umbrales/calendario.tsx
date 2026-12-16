'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ANTES_DE_APROBAR,
  NOMBRE_OBLIGACION,
  ROLES_DIRECCION,
  TIPOS_OBLIGACION,
  editarObligacionSchema,
  ejercicio63Schema,
  evidenciaObligacionSchema,
  tieneRol,
  todayIso,
  type EditarObligacionInput,
  type EvidenciaObligacionInput,
  type GenerarCalendarioInput,
  type ObligacionCalendarioDto,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  Modal,
  TableSkeleton,
} from '@/components/ui';
import { cumplimientoLegalApi, documentsApi } from '@/lib/api';
import {
  SEMAFOROS,
  calendarioCsv,
  nombreObligacion,
  validarCalendario,
  type FilaCalendario,
} from '@/lib/cumplimiento-legal';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, celda, formCls, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta, useCambio, type Props63 } from './comunes';

type Accion = 'evidencia' | 'editar' | 'reabrir' | 'no-aplica';
type Responsables = { id: string; nombre: string }[];

/** Lo que vence en el año, con su semáforo, responsable y evidencia. */
export function Calendario({ ejercicio: anio, usuario }: Props63) {
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [sel, setSel] = useState<{
    o: ObligacionCalendarioDto;
    accion: Accion;
  } | null>(null);
  const [generando, setGenerando] = useState(false);
  const q = useQuery({
    queryKey: ['umbrales', 'calendario', usuario.id, anio],
    queryFn: () => cumplimientoLegalApi.calendario(anio),
    retry: false,
  });
  const responsables = useQuery({
    queryKey: ['umbrales', 'responsables', usuario.id],
    queryFn: () => cumplimientoLegalApi.responsables(),
    enabled: gestiona,
    retry: false,
  });
  const personas = responsables.data?.responsables ?? [];
  const decidir = useCambio(
    (
      d: {
        id: string;
        version: number;
        accion: 'reabrir' | 'no-aplica';
        motivo: string;
      },
      clave,
    ) =>
      cumplimientoLegalApi.decidirObligacion(
        d.id,
        d.accion,
        d.motivo,
        d.version,
        clave,
      ),
    (d) =>
      d.accion === 'reabrir'
        ? 'Obligación reabierta'
        : 'Obligación marcada como no aplicable',
  );
  const cerrar = () => setSel(null);
  const boton = (o: ObligacionCalendarioDto, accion: Accion, texto: string) => (
    <button
      type="button"
      className={btnGhostCls}
      onClick={() => setSel({ o, accion })}
    >
      {texto}
    </button>
  );
  return (
    <>
      <AvisoError error={q.error ?? responsables.error} />
      <div className="flex flex-wrap gap-2">
        {gestiona && !generando && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setGenerando(true)}
          >
            Añadir obligaciones
          </button>
        )}
        <button
          type="button"
          className={`${btnGhostCls} disabled:opacity-50`}
          disabled={!q.data?.obligaciones.length}
          onClick={() =>
            descargar(
              `calendario-societario-${anio}.csv`,
              calendarioCsv(q.data!.obligaciones),
            )
          }
        >
          Exportar a CSV
        </button>
      </div>
      {generando && (
        <Generar
          cuentas={anio - 1}
          personas={personas}
          onCerrar={() => setGenerando(false)}
        />
      )}
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && (
        <Tabla
          nombre={`Obligaciones que vencen en ${anio}`}
          columnas={[
            'Obligación',
            'Vencimiento',
            'Semáforo',
            'Responsable',
            'Evidencia',
            'Acciones',
          ]}
        >
          {q.data.obligaciones.map((o) => (
            <tr key={o.id} data-testid={`obligacion-${o.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {nombreObligacion(o)}
                <span className="block text-xs font-normal text-slate-600">
                  Cuentas de {o.ejercicio} · {o.norma}
                </span>
              </th>
              <td className={`${celda} whitespace-nowrap`}>
                {o.vencimiento}
                {o.estimado && ' (estimado)'}
                {o.diasRestantes !== null && o.diasRestantes >= 0 && (
                  <span className="block text-xs text-slate-600">
                    Quedan {o.diasRestantes} días
                  </span>
                )}
              </td>
              <td className={celda}>
                <Etiqueta {...SEMAFOROS[o.semaforo]} />
                {o.motivo && (
                  <span className="block text-xs text-slate-600">
                    {o.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>{o.responsable ?? 'Sin asignar'}</td>
              <td className={celda}>
                {o.evidencia
                  ? `${o.evidencia.referencia}, ${o.evidencia.fecha}`
                  : '—'}
                {o.evidencia && (
                  <span
                    className="block text-xs text-slate-600"
                    title={o.evidencia.sha256}
                  >
                    SHA-256 {o.evidencia.sha256.slice(0, 12)}…
                  </span>
                )}
              </td>
              <td className={celda}>
                {gestiona && o.estado === 'pendiente' && (
                  <>
                    {boton(o, 'evidencia', 'Aportar evidencia')}
                    {boton(o, 'editar', 'Cambiar')}
                  </>
                )}
                {o.estado === 'pendiente' &&
                  tieneRol(usuario.role, ROLES_DIRECCION) &&
                  boton(o, 'no-aplica', 'No aplica')}
                {gestiona &&
                  o.estado !== 'pendiente' &&
                  boton(o, 'reabrir', 'Reabrir')}
              </td>
            </tr>
          ))}
          {q.data.obligaciones.length === 0 && (
            <SinFilas columnas={6} texto={`Nada vence en ${anio}.`} />
          )}
        </Tabla>
      )}
      {sel?.accion === 'evidencia' && (
        <Evidencia o={sel.o} usuarioId={usuario.id} onCerrar={cerrar} />
      )}
      {sel?.accion === 'editar' && (
        <Editar o={sel.o} personas={personas} onCerrar={cerrar} />
      )}
      {(sel?.accion === 'reabrir' || sel?.accion === 'no-aplica') && (
        <DecisionModal
          titulo={sel.accion === 'reabrir' ? 'Reabrir' : 'No aplica'}
          descripcion={
            sel.accion === 'reabrir'
              ? `${nombreObligacion(sel.o)} vuelve a pendiente. La evidencia retirada queda en la auditoría.`
              : `${nombreObligacion(sel.o)} dejará de avisar. Confírmalo con la asesoría.`
          }
          pideMotivo
          ocupado={decidir.isPending}
          onCerrar={cerrar}
          onConfirmar={(motivo) =>
            decidir.mutate(
              {
                id: sel.o.id,
                version: sel.o.version,
                accion: sel.accion as 'reabrir' | 'no-aplica',
                motivo: motivo!,
              },
              { onSettled: cerrar },
            )
          }
        />
      )}
    </>
  );
}

/** El navegador añade el BOM para que Excel respete los acentos. */
function descargar(nombre: string, csv: string) {
  const url = URL.createObjectURL(
    new Blob([String.fromCharCode(0xfeff), csv], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

const SelectorPersona = ({
  personas,
  valor,
  onCambio,
}: {
  personas: Responsables;
  valor: string;
  onCambio: (id: string) => void;
}) => (
  <label>
    <span className={labelCls}>Responsable</span>
    <select
      className={fieldCls}
      value={valor}
      onChange={(e) => onCambio(e.target.value)}
    >
      <option value="">Sin asignar</option>
      {personas.map((p) => (
        <option key={p.id} value={p.id}>
          {p.nombre}
        </option>
      ))}
    </select>
  </label>
);

function Generar({
  cuentas,
  personas,
  onCerrar,
}: {
  cuentas: number;
  personas: Responsables;
  onCerrar: () => void;
}) {
  const toast = useToast();
  const [texto, setTexto] = useState(String(cuentas));
  // Ni plazos ni normas se proponen: los aporta quien los conoce.
  const [filas, setFilas] = useState<FilaCalendario[]>(() =>
    TIPOS_OBLIGACION.map((tipo) => ({
      tipo,
      incluir: false,
      descripcion: '',
      meses: '',
      desde: 'cierre',
      norma: '',
      responsableId: '',
    })),
  );
  const ejercicio = ejercicio63Schema.safeParse(texto);
  const datos = validarCalendario(filas);
  const generar = useCambio(
    async (d: GenerarCalendarioInput & { ejercicio: number }, clave) => {
      const { ejercicio, ...resto } = d;
      const r = await cumplimientoLegalApi.generarCalendario(
        ejercicio,
        resto,
        clave,
      );
      if (r.omitidas.length)
        toast(
          'No se ha creado el nombramiento de auditor: las cifras confirman que no hay que auditar',
        );
    },
    () => {
      onCerrar();
      return 'Calendario actualizado';
    },
  );
  return (
    <form
      aria-label="Añadir obligaciones"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && ejercicio.success && !generar.isPending)
          generar.mutate({ ...datos.data, ejercicio: ejercicio.data });
      }}
    >
      <label>
        <span className={labelCls}>Cuentas del ejercicio</span>
        <input
          type="number"
          className={fieldCls}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
        />
      </label>
      <p className="text-slate-600">
        Marca las obligaciones e indica su plazo en meses y su norma. El ERP no
        propone plazos.
      </p>
      {filas.map((f, i) => {
        const poner = (d: Partial<FilaCalendario>) =>
          setFilas(filas.map((x, j) => (j === i ? { ...x, ...d } : x)));
        return (
          <fieldset
            key={f.tipo}
            className="rounded-xl border border-slate-200 p-3"
          >
            <legend className="px-1 font-medium">
              <label>
                <input
                  type="checkbox"
                  className="mr-2"
                  checked={f.incluir}
                  onChange={(e) => poner({ incluir: e.target.checked })}
                />
                {NOMBRE_OBLIGACION[f.tipo]}
              </label>
            </legend>
            {f.incluir && (
              <div className="grid gap-3 sm:grid-cols-4">
                <label>
                  <span className={labelCls}>Plazo en meses</span>
                  <input
                    type="number"
                    min={0}
                    max={24}
                    className={fieldCls}
                    value={f.meses}
                    onChange={(e) => poner({ meses: e.target.value })}
                  />
                </label>
                <label>
                  <span className={labelCls}>Cuenta desde</span>
                  <select
                    className={fieldCls}
                    value={f.desde}
                    onChange={(e) => poner({ desde: e.target.value })}
                  >
                    <option value="cierre">El cierre del ejercicio</option>
                    {!ANTES_DE_APROBAR.includes(f.tipo) && (
                      <option value="aprobacion">La aprobación</option>
                    )}
                  </select>
                </label>
                <label>
                  <span className={labelCls}>Norma</span>
                  <input
                    className={fieldCls}
                    value={f.norma}
                    onChange={(e) => poner({ norma: e.target.value })}
                  />
                </label>
                <SelectorPersona
                  personas={personas}
                  valor={f.responsableId}
                  onCambio={(responsableId) => poner({ responsableId })}
                />
                {f.tipo === 'decision_socio_unico' && (
                  <label>
                    <span className={labelCls}>Decisión</span>
                    <input
                      className={fieldCls}
                      value={f.descripcion}
                      onChange={(e) => poner({ descripcion: e.target.value })}
                    />
                  </label>
                )}
              </div>
            )}
          </fieldset>
        );
      })}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cancelar
        </button>
        <button
          type="submit"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={!datos.success || !ejercicio.success || generar.isPending}
        >
          Crear obligaciones
        </button>
      </div>
    </form>
  );
}

function Editar({
  o,
  personas,
  onCerrar,
}: {
  o: ObligacionCalendarioDto;
  personas: Responsables;
  onCerrar: () => void;
}) {
  const [responsableId, setResponsable] = useState(o.responsableId ?? '');
  const [vencimiento, setVencimiento] = useState(o.vencimiento);
  const [motivo, setMotivo] = useState('');
  const cambiaFecha = vencimiento !== o.vencimiento;
  const datos = editarObligacionSchema.safeParse({
    ...(responsableId !== (o.responsableId ?? '') && {
      responsableId: responsableId || null,
    }),
    ...(cambiaFecha && { vencimiento, motivo }),
  });
  const editar = useCambio(
    (d: EditarObligacionInput & { version: number }, clave) => {
      const { version, ...resto } = d;
      return cumplimientoLegalApi.editarObligacion(o.id, resto, version, clave);
    },
    () => {
      onCerrar();
      return 'Obligación actualizada';
    },
  );
  return (
    <Modal open title={nombreObligacion(o)} onClose={onCerrar}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (datos.success && !editar.isPending)
            editar.mutate({ ...datos.data, version: o.version });
        }}
      >
        <SelectorPersona
          personas={
            o.responsableId && !personas.some((p) => p.id === o.responsableId)
              ? [
                  ...personas,
                  { id: o.responsableId, nombre: o.responsable ?? 'Actual' },
                ]
              : personas
          }
          valor={responsableId}
          onCambio={setResponsable}
        />
        <label className="block">
          <span className={labelCls}>Vencimiento</span>
          <input
            type="date"
            className={fieldCls}
            value={vencimiento}
            onChange={(e) => setVencimiento(e.target.value)}
          />
        </label>
        {cambiaFecha && (
          <label className="block">
            <span className={labelCls}>Motivo del cambio de fecha</span>
            <input
              className={fieldCls}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
        )}
        <Botones
          valido={datos.success && !editar.isPending}
          texto="Guardar cambios"
          onCerrar={onCerrar}
        />
      </form>
    </Modal>
  );
}

/** Un mismo documento puede probar varias obligaciones: se busca o se sube. */
function Evidencia({
  o,
  usuarioId,
  onCerrar,
}: {
  o: ObligacionCalendarioDto;
  usuarioId: string;
  onCerrar: () => void;
}) {
  const avisar = useAvisarError();
  const [busqueda, setBusqueda] = useState('');
  const [documentoId, setDocumento] = useState('');
  const [subido, setSubido] = useState<{ id: string; fileName: string }>();
  const [subiendo, setSubiendo] = useState(false);
  const [fecha, setFecha] = useState('');
  const [referencia, setReferencia] = useState('');
  const docs = useQuery({
    queryKey: ['umbrales', 'documentos', usuarioId, busqueda],
    queryFn: () => documentsApi.list(busqueda, '', ''),
    enabled: busqueda.trim().length >= 3,
    retry: false,
  });
  const lista = [
    ...(subido ? [subido] : []),
    ...(docs.data ?? []).filter((d) => d.id !== subido?.id),
  ];
  // Al buscar otra cosa, lo elegido puede dejar de estar a la vista.
  const elegido = lista.some((d) => d.id === documentoId) ? documentoId : '';
  const datos = evidenciaObligacionSchema.safeParse({
    documentoId: elegido,
    fecha,
    referencia,
  });
  const aportar = useCambio(
    (d: EvidenciaObligacionInput, clave) =>
      cumplimientoLegalApi.aportarEvidencia(o.id, d, o.version, clave),
    () => {
      onCerrar();
      return 'Obligación cumplida';
    },
  );
  const subir = async (file: File) => {
    setSubiendo(true);
    try {
      const d = await documentsApi.upload(file, { docType: 'otro' });
      setSubido(d);
      setDocumento(d.id);
    } catch (e) {
      avisar(e);
    } finally {
      setSubiendo(false);
    }
  };
  return (
    <Modal open title={`Evidencia: ${nombreObligacion(o)}`} onClose={onCerrar}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (datos.success && !aportar.isPending) aportar.mutate(datos.data);
        }}
      >
        <p className="text-sm text-gray-600">
          Adjunta el documento que prueba el hecho. El ERP no presenta ni
          deposita nada.
        </p>
        <label className="block">
          <span className={labelCls}>Subir documento (PDF o imagen)</span>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={subiendo}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void subir(f);
            }}
          />
        </label>
        <label className="block">
          <span className={labelCls}>O buscar uno ya subido</span>
          <input
            className={fieldCls}
            placeholder="Tres letras o más"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </label>
        <AvisoError error={docs.error} />
        <label className="block">
          <span className={labelCls}>Documento</span>
          <select
            className={fieldCls}
            value={elegido}
            onChange={(e) => setDocumento(e.target.value)}
          >
            <option value="">Sin elegir</option>
            {lista.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fileName}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>Fecha del hecho</span>
          <input
            type="date"
            max={todayIso()}
            className={fieldCls}
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </label>
        <label className="block">
          <span className={labelCls}>Referencia (acta, justificante)</span>
          <input
            className={fieldCls}
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
          />
        </label>
        <Botones
          valido={datos.success && !aportar.isPending && !subiendo}
          texto="Dar por cumplida"
          onCerrar={onCerrar}
        />
      </form>
    </Modal>
  );
}

const Botones = ({
  valido,
  texto,
  onCerrar,
}: {
  valido: boolean;
  texto: string;
  onCerrar: () => void;
}) => (
  <div className="flex justify-end gap-2">
    <button type="button" className={btnGhostCls} onClick={onCerrar}>
      Cancelar
    </button>
    <button
      type="submit"
      className={`${btnPrimaryCls} disabled:opacity-50`}
      disabled={!valido}
    >
      {texto}
    </button>
  </div>
);
