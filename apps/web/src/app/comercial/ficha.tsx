'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  adjudicarOfertaSchema,
  competidorSchema,
  importarBc3OfertaSchema,
  NOMBRE_TIPOLOGIA_OBRA,
  ofertaSchema,
  perderSchema,
  precioPorMargen,
  type AdjudicarOfertaInput,
  type CompetidorInput,
  type ImportarBc3OfertaInput,
  type OfertaInput,
  type OportunidadDetalleDto,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { comercialApi } from '@/lib/api';
import {
  cantidad68,
  centimos68,
  ESTADO_OFERTA,
  ETAPA,
  importe68,
  lineasDe,
  margenDe,
  pb68,
  textoLineas,
} from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';
import { ModalMotivo68, useCambio68, type Props68 } from './comunes';
import { FormOportunidad } from './embudo';

type Oferta = OportunidadDetalleDto['ofertas'][number];
type Modal =
  | { tipo: 'corregir' | 'oferta' | 'descartar' | 'perder' }
  | { tipo: 'estudio' | 'bc3' | 'competidor' | 'adjudicar'; oferta: Oferta };
const ABIERTAS = ['prospecto', 'estudio', 'presentada'];

export function Ficha({
  usuario,
  id,
  onVolver,
}: Props68 & { id: string; onVolver: () => void }) {
  const { can } = usePermisos();
  const [modal, setModal] = useState<Modal | null>(null);
  const q = useQuery({
    queryKey: ['fase68', 'oportunidad', usuario.companyId, usuario.id, id],
    queryFn: () => comercialApi.oportunidad(id),
    retry: false,
  });
  const aprobar = useCambio68(
    (o: Oferta, clave) => comercialApi.aprobarMargen(o.id, o.version, clave),
    (o) => `Margen de la v${o.number} aprobado`,
  );
  const presentar = useCambio68(
    (o: Oferta, clave) => comercialApi.presentar(o.id, o.version, clave),
    (o) => `Oferta v${o.number} presentada`,
  );
  const op = q.data;
  const editar = can('editar', 'comercial');
  const decidir = can('cambiarEstado', 'comercial');
  const abierta = !!op && ABIERTAS.includes(op.stage);
  const viva = op?.ofertas.find(
    (o) => o.status === 'borrador' || o.status === 'presentada',
  );
  const cerrar = () => setModal(null);
  return (
    <>
      <button type="button" className={btnGhostCls} onClick={onVolver}>
        ← Volver al embudo
      </button>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {op && (
        <>
          <section
            aria-label="Oportunidad"
            className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <h2 className="text-lg font-semibold">
              {op.code} · {op.title} <Etiqueta {...ETAPA[op.stage]} />
            </h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-3">
              <Dato t="Cliente" v={op.clienteNombre ?? '—'} />
              <Dato t="Tipología" v={NOMBRE_TIPOLOGIA_OBRA[op.typology]} />
              <Dato t="Probabilidad" v={pb68(op.probabilityBps)} />
              <Dato
                t="Importe estimado"
                v={importe68(op.estimatedAmountCents)}
              />
              <Dato t="Decisión prevista" v={op.decisionDate ?? '—'} />
              <Dato t="Margen mínimo" v={pb68(op.margenMinimoPb)} />
              {op.licitacion && (
                <Dato
                  t="Licitación"
                  v={`${op.licitacion.reference} · límite ${op.licitacion.deadline}`}
                />
              )}
              {op.closeReason && (
                <Dato t="Motivo de cierre" v={op.closeReason} />
              )}
              {op.winnerName && (
                <Dato
                  t="Adjudicataria"
                  v={`${op.winnerName} · ${importe68(op.winnerAmountCents)}`}
                />
              )}
            </dl>
            {abierta && editar && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btnPrimaryCls}
                  onClick={() => setModal({ tipo: 'oferta' })}
                >
                  {viva ? 'Nueva versión de la oferta' : 'Crear oferta'}
                </button>
                <button
                  type="button"
                  className={btnGhostCls}
                  onClick={() => setModal({ tipo: 'corregir' })}
                >
                  Corregir datos
                </button>
                {op.stage === 'presentada' && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setModal({ tipo: 'perder' })}
                  >
                    Marcar perdida
                  </button>
                )}
                <button
                  type="button"
                  className={btnGhostCls}
                  onClick={() => setModal({ tipo: 'descartar' })}
                >
                  Descartar
                </button>
              </div>
            )}
          </section>
          <Tabla
            nombre="Versiones de la oferta"
            columnas={[
              'Versión',
              'Estado',
              'Coste',
              'Venta',
              'Margen',
              'Sin coste',
              'Competidores',
              '',
            ]}
          >
            {op.ofertas.map((o) => (
              <tr key={o.id} data-testid={`oferta-v${o.number}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  v{o.number}
                </th>
                <td className={celda}>
                  <Etiqueta {...ESTADO_OFERTA[o.status]} />
                  {o.requiereAprobacionMargen && (
                    <span className="ml-1 text-xs text-amber-800">
                      Falta aprobar el margen
                    </span>
                  )}
                </td>
                <td className={cifra}>{importe68(o.costCents)}</td>
                <td className={cifra}>{importe68(o.saleCents)}</td>
                <td className={cifra}>{pb68(o.marginBps)}</td>
                <td className={cifra}>{o.unpricedLines}</td>
                <td className={celda}>
                  {o.competidores
                    .map(
                      (c) =>
                        `${c.name}${c.amountCents ? ` (${importe68(c.amountCents)})` : ''}${c.winner ? ' · ganador' : ''}`,
                    )
                    .join('; ') || '—'}
                </td>
                <td className={`${celda} space-x-1 whitespace-nowrap`}>
                  {o.status === 'borrador' && editar && (
                    <>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setModal({ tipo: 'estudio', oferta: o })}
                      >
                        Editar estudio
                      </button>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setModal({ tipo: 'bc3', oferta: o })}
                      >
                        Importar BC3
                      </button>
                    </>
                  )}
                  {o.status === 'borrador' &&
                    o.requiereAprobacionMargen &&
                    decidir && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={aprobar.isPending}
                        onClick={() => aprobar.mutate(o)}
                      >
                        Aprobar margen
                      </button>
                    )}
                  {o.status === 'borrador' && editar && (
                    <button
                      type="button"
                      className={btnPrimaryCls}
                      disabled={presentar.isPending}
                      onClick={() => presentar.mutate(o)}
                    >
                      Presentar
                    </button>
                  )}
                  {(o.status === 'presentada' || o.status === 'perdida') &&
                    editar && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          setModal({ tipo: 'competidor', oferta: o })
                        }
                      >
                        Añadir competidor
                      </button>
                    )}
                  {o.status === 'presentada' && decidir && (
                    <button
                      type="button"
                      className={btnPrimaryCls}
                      onClick={() => setModal({ tipo: 'adjudicar', oferta: o })}
                    >
                      Adjudicar
                    </button>
                  )}
                  {o.projectId && (
                    <a
                      className="text-sky-700 underline"
                      href={`/obras/${o.projectId}`}
                    >
                      Ver obra
                    </a>
                  )}
                </td>
              </tr>
            ))}
            {op.ofertas.length === 0 && (
              <SinFilas columnas={8} texto="Todavía sin oferta." />
            )}
          </Tabla>
          {op.ofertas[0] && <Estudio oferta={op.ofertas[0]} />}
          {modal && (
            <Modales
              usuario={usuario}
              op={op}
              viva={viva}
              modal={modal}
              onCerrar={cerrar}
            />
          )}
        </>
      )}
    </>
  );
}

const Dato = ({ t, v }: { t: string; v: string }) => (
  <div>
    <dt className="text-xs text-slate-500">{t}</dt>
    <dd>{v}</dd>
  </div>
);

function Estudio({ oferta }: { oferta: Oferta }) {
  return (
    <Tabla
      nombre={`Estudio de costes de la v${oferta.number}`}
      columnas={[
        'Código',
        'Concepto',
        'Unidad',
        'Cantidad',
        'Coste unitario',
        'Origen',
      ]}
    >
      {oferta.lines.map((l) => (
        <tr key={l.codigo}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {l.codigo}
          </th>
          <td className={celda}>{l.concepto}</td>
          <td className={celda}>{l.unidad}</td>
          <td className={cifra}>{cantidad68(l.cantidadMilesimas)}</td>
          <td className={cifra}>
            {l.costeUnitarioCentimos === null
              ? 'Falta'
              : importe68(l.costeUnitarioCentimos)}
          </td>
          <td className={celda}>
            {
              { manual: 'Manual', bc3: 'BC3', banco: 'Banco de precios' }[
                l.origen
              ]
            }
          </td>
        </tr>
      ))}
      {oferta.lines.length === 0 && (
        <SinFilas
          columnas={6}
          texto="Sin líneas: importa un BC3 o escríbelas."
        />
      )}
    </Tabla>
  );
}

function Modales({
  usuario,
  op,
  viva,
  modal,
  onCerrar,
}: Props68 & {
  op: OportunidadDetalleDto;
  viva: Oferta | undefined;
  modal: Modal;
  onCerrar: () => void;
}) {
  const descartar = useCambio68(
    (motivo: string, clave) =>
      comercialApi.descartar(op.id, motivo, op.version, clave),
    () => {
      onCerrar();
      return 'Oportunidad descartada';
    },
  );
  switch (modal.tipo) {
    case 'corregir':
      return (
        <FormOportunidad
          usuario={usuario}
          onCerrar={onCerrar}
          inicial={{
            id: op.id,
            version: op.version,
            datos: {
              codigo: op.code,
              titulo: op.title,
              clienteId: op.clientId,
              tipologia: op.typology,
              contratacion: op.procurement,
              licitacionId: op.tenderId,
              importeEstimadoCentimos: op.estimatedAmountCents,
              probabilidadPb: op.probabilityBps,
              fechaDecision: op.decisionDate,
              notas: op.notes,
            },
          }}
        />
      );
    case 'oferta':
      return <FormOferta op={op} viva={viva} onCerrar={onCerrar} />;
    case 'estudio':
      return <FormOferta op={op} oferta={modal.oferta} onCerrar={onCerrar} />;
    case 'bc3':
      return <FormBc3 oferta={modal.oferta} onCerrar={onCerrar} />;
    case 'competidor':
      return <FormCompetidor oferta={modal.oferta} onCerrar={onCerrar} />;
    case 'adjudicar':
      return (
        <FormAdjudicar op={op} oferta={modal.oferta} onCerrar={onCerrar} />
      );
    case 'perder':
      return <FormPerder op={op} onCerrar={onCerrar} />;
    case 'descartar':
      return (
        <ModalMotivo68
          titulo={`Descartar ${op.code}`}
          texto="Descartar"
          ocupado={descartar.isPending}
          onCerrar={onCerrar}
          onEnviar={(m) => descartar.mutate(m)}
        />
      );
  }
}

/** Sin `oferta` crea una versión (sustituye la viva); con ella corrige el borrador. */
function FormOferta({
  op,
  viva,
  oferta,
  onCerrar,
}: {
  op: OportunidadDetalleDto;
  viva?: Oferta;
  oferta?: Oferta;
  onCerrar: () => void;
}) {
  const base = oferta ?? viva;
  const [lineas, setLineas] = useState(base ? textoLineas(base.lines) : '');
  const [margen, setMargen] = useState(
    base?.targetMarginBps != null
      ? pb68(base.targetMarginBps).replace(/\s?%$/, '')
      : '',
  );
  // La venta escrita a mano se conserva aunque haya margen objetivo.
  const ventaFija =
    !!base &&
    (base.targetMarginBps == null ||
      BigInt(base.saleCents) !==
        precioPorMargen(BigInt(base.costCents), base.targetMarginBps));
  const [venta, setVenta] = useState(
    ventaFija ? importe68(base.saleCents).replace(/\s?€$/, '') : '',
  );
  const lista = lineasDe(lineas);
  const r = ofertaSchema.safeParse({
    lineas: lista ?? [{}],
    margenObjetivoPb: margen.trim() ? (margenDe(margen) ?? 99_999) : null,
    ventaCentimos: venta.trim() ? (centimos68(venta) ?? 'x') : null,
    validaHasta: base?.validUntil ?? null,
    notas: base?.notes ?? null,
  });
  const guardar = useCambio68(
    (d: OfertaInput, clave) =>
      oferta
        ? comercialApi.editarOferta(oferta.id, d, oferta.version, clave)
        : comercialApi.crearOferta(op.id, d, clave, viva?.version),
    () => {
      onCerrar();
      return oferta ? 'Estudio corregido' : 'Versión de la oferta creada';
    },
  );
  return (
    <ModalFormulario
      titulo={
        oferta
          ? `Estudio de la v${oferta.number}`
          : 'Nueva versión de la oferta'
      }
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      {viva && !oferta && (
        <p className="text-sm text-amber-800">
          La v{viva.number} ({ESTADO_OFERTA[viva.status].texto.toLowerCase()})
          quedará sustituida.
        </p>
      )}
      <Area
        etiqueta="Líneas: «código; concepto; unidad; cantidad; coste unitario €», una por fila"
        valor={lineas}
        onCambio={setLineas}
      />
      <Campo
        etiqueta="Margen objetivo sobre la venta (%)"
        valor={margen}
        onCambio={setMargen}
      />
      <Campo
        etiqueta="O precio de venta (€)"
        valor={venta}
        onCambio={setVenta}
      />
    </ModalFormulario>
  );
}

function FormBc3({
  oferta,
  onCerrar,
}: {
  oferta: Oferta;
  onCerrar: () => void;
}) {
  const [contenido, setContenido] = useState('');
  const [usarBanco, setUsarBanco] = useState(true);
  const r = importarBc3OfertaSchema.safeParse({ contenido, usarBanco });
  const importar = useCambio68(
    (d: ImportarBc3OfertaInput, clave) =>
      comercialApi.importarBc3(oferta.id, d, oferta.version, clave),
    () => {
      onCerrar();
      return 'BC3 importado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Importar BC3 en la v${oferta.number}`}
      texto="Importar"
      datos={r.data}
      ocupado={importar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => importar.mutate(d)}
    >
      <label className="block text-sm">
        Fichero BC3
        <input
          type="file"
          accept=".bc3,.BC3,text/plain"
          className="mt-1 block"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setContenido(await f.text());
          }}
        />
      </label>
      <Area
        etiqueta="O pega el contenido"
        valor={contenido}
        onCambio={setContenido}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={usarBanco}
          onChange={(e) => setUsarBanco(e.target.checked)}
        />
        Completar los costes que falten con el banco de precios
      </label>
    </ModalFormulario>
  );
}

function FormCompetidor({
  oferta,
  onCerrar,
}: {
  oferta: Oferta;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState('');
  const [importe, setImporte] = useState('');
  const [ganador, setGanador] = useState(false);
  const r = competidorSchema.safeParse({
    nombre: nombre.trim(),
    importeCentimos: importe.trim() ? (centimos68(importe) ?? 'x') : null,
    ganador,
  });
  const anotar = useCambio68(
    (d: CompetidorInput, clave) => comercialApi.competidor(oferta.id, d, clave),
    () => {
      onCerrar();
      return 'Competidor anotado';
    },
  );
  return (
    <ModalFormulario
      titulo="Añadir competidor"
      texto="Añadir"
      datos={r.data}
      ocupado={anotar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => anotar.mutate(d)}
    >
      <Campo etiqueta="Empresa" valor={nombre} onCambio={setNombre} />
      <Campo
        etiqueta="Importe ofertado (€)"
        valor={importe}
        onCambio={setImporte}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={ganador}
          onChange={(e) => setGanador(e.target.checked)}
        />
        Ganó la licitación
      </label>
    </ModalFormulario>
  );
}

function FormAdjudicar({
  op,
  oferta,
  onCerrar,
}: {
  op: OportunidadDetalleDto;
  oferta: Oferta;
  onCerrar: () => void;
}) {
  const [codigo, setCodigo] = useState('');
  const [nombre, setNombre] = useState(op.title);
  const [fecha, setFecha] = useState('');
  const [inicio, setInicio] = useState('');
  const [fin, setFin] = useState('');
  const r = adjudicarOfertaSchema.safeParse({
    codigoObra: codigo.trim(),
    nombreObra: nombre.trim() || null,
    fechaAdjudicacion: fecha,
    fechaInicio: inicio || null,
    fechaFin: fin || null,
  });
  const adjudicar = useCambio68(
    (d: AdjudicarOfertaInput, clave) =>
      comercialApi.adjudicar(oferta.id, d, oferta.version, clave),
    (d) => {
      onCerrar();
      return `Adjudicada: obra ${d.codigoObra} creada con su presupuesto`;
    },
  );
  return (
    <ModalFormulario
      titulo={`Adjudicar la v${oferta.number} (${importe68(oferta.saleCents)})`}
      texto="Adjudicar y crear la obra"
      datos={r.data}
      ocupado={adjudicar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => adjudicar.mutate(d)}
    >
      <p className="text-sm text-slate-600">
        Se crea la obra adjudicada con el contrato igual a la venta, su
        presupuesto de coste con el estudio y el perfil económico.
      </p>
      <Campo etiqueta="Código de la obra" valor={codigo} onCambio={setCodigo} />
      <Campo etiqueta="Nombre de la obra" valor={nombre} onCambio={setNombre} />
      <Campo
        etiqueta="Fecha de adjudicación"
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
      <Campo
        etiqueta="Inicio previsto"
        type="date"
        valor={inicio}
        onCambio={setInicio}
      />
      <Campo
        etiqueta="Fin previsto"
        type="date"
        valor={fin}
        onCambio={setFin}
      />
    </ModalFormulario>
  );
}

function FormPerder({
  op,
  onCerrar,
}: {
  op: OportunidadDetalleDto;
  onCerrar: () => void;
}) {
  const [ganador, setGanador] = useState('');
  const [importe, setImporte] = useState('');
  const importeC = importe.trim() ? centimos68(importe) : null;
  const perder = useCambio68(
    (motivo: string, clave) => {
      const d = perderSchema.parse({
        motivo,
        ganador: ganador.trim() || null,
        importeGanadorCentimos: importeC,
      });
      return comercialApi.perder(op.id, d, op.version, clave);
    },
    () => {
      onCerrar();
      return 'Oportunidad perdida';
    },
  );
  return (
    <ModalMotivo68
      titulo={`Marcar ${op.code} como perdida`}
      texto="Marcar perdida"
      ocupado={perder.isPending}
      onCerrar={onCerrar}
      onEnviar={(m) => perder.mutate(m)}
      valido={!importe.trim() || importeC !== null}
    >
      <Campo etiqueta="Adjudicataria" valor={ganador} onCambio={setGanador} />
      <Campo
        etiqueta="Importe de la adjudicataria (€)"
        valor={importe}
        onCambio={setImporte}
      />
    </ModalMotivo68>
  );
}
