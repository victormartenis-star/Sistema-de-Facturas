'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ROLES_LECTURA_ADMINISTRACION,
  TIPOS_FORMULA_REVISION,
  facturarRevisionSchema,
  formulaRevisionSchema,
  reclamacionDemoraSchema,
  tieneRol,
  toCents,
  hoyMadrid,
  type FacturarRevisionInput,
  type FormulaRevisionDto,
  type FormulaRevisionInput,
  type ReclamacionDemoraInput,
  type RevisionPreciosDto,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import {
  contactsApi,
  contratacionPublicaApi,
  contratosObraApi,
  invoicesApi,
  projectsApi,
} from '@/lib/api';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import {
  ESTADO_FORMULA,
  ESTADO_RECLAMACION,
  ESTADO_REVISION,
  MOTIVO_SIN_REVISION,
  kt67,
  pbDe,
  terminosDe,
} from '@/lib/revision-precios';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';
import { ModalFecha, ModalMotivo, useCambio67, type Props67 } from './comunes';

const euros = (importe: string) => eurosCentimos(toCents(importe).toString());

/** Contratos con el cliente, con su obra y su cliente. */
function useContratos(sesion: string) {
  const contratos = useQuery({
    queryKey: ['fase67', 'contratos', sesion],
    queryFn: () => contratosObraApi.list(),
    retry: false,
  });
  const obras = useQuery({
    queryKey: ['fase67', 'obras', sesion],
    queryFn: () => projectsApi.list('', ''),
    retry: false,
  });
  const contactos = useQuery({
    queryKey: ['fase67', 'contactos', sesion],
    queryFn: () => contactsApi.list('', ''),
    retry: false,
  });
  const obra = new Map((obras.data ?? []).map((o) => [o.id, o.code]));
  const cliente = new Map(
    (contactos.data ?? []).map((c) => [c.id, c.legalName]),
  );
  return {
    error: contratos.error,
    opciones: Object.fromEntries(
      (contratos.data ?? [])
        .filter((c) => c.tipo === 'cliente')
        .map((c) => [
          c.id,
          `${obra.get(c.projectId) ?? 'Obra'} · ${cliente.get(c.contactId) ?? 'Cliente'}`,
        ]),
    ),
  };
}

export function Contratos({ usuario }: Props67) {
  const [contratoId, setContratoId] = useState('');
  // La caché no se limpia al cambiar de sesión: las claves llevan empresa y usuario.
  const sesion = `${usuario.companyId}:${usuario.id}`;
  const c = useContratos(sesion);
  const administracion = tieneRol(usuario.role, ROLES_LECTURA_ADMINISTRACION);
  return (
    <>
      <AvisoError error={c.error} />
      <div className="max-w-xl">
        <Selector
          etiqueta="Contrato con el cliente"
          valor={contratoId}
          onCambio={setContratoId}
          vacio="Elige un contrato"
          opciones={c.opciones}
        />
      </div>
      {contratoId && (
        <div key={contratoId} className="space-y-6">
          <Revision contratoId={contratoId} sesion={sesion} />
          {administracion && (
            <Garantias contratoId={contratoId} sesion={sesion} />
          )}
          {administracion && <Demora contratoId={contratoId} sesion={sesion} />}
        </div>
      )}
    </>
  );
}

/* ─────────────────────────── fórmula y revisiones ─────────────────────────── */

function Revision({
  contratoId,
  sesion,
}: {
  contratoId: string;
  sesion: string;
}) {
  const { can } = usePermisos();
  const [formula, setFormula] = useState<FormulaRevisionDto | 'nueva' | null>(
    null,
  );
  const [anulando, setAnulando] = useState<FormulaRevisionDto | null>(null);
  const [facturando, setFacturando] = useState<RevisionPreciosDto | null>(null);
  const [anulandoRev, setAnulandoRev] = useState<RevisionPreciosDto | null>(
    null,
  );
  const q = useQuery({
    queryKey: ['fase67', 'revision', sesion, contratoId],
    queryFn: () => contratacionPublicaApi.revision(contratoId),
    retry: false,
  });
  const activar = useCambio67(
    (f: FormulaRevisionDto, clave) =>
      contratacionPublicaApi.activarFormula(contratoId, f.id, f.version, clave),
    () => 'Fórmula en vigor',
  );
  const anular = useCambio67(
    (d: { f: FormulaRevisionDto; motivo: string }, clave) =>
      contratacionPublicaApi.anularFormula(
        contratoId,
        d.f.id,
        d.motivo,
        d.f.version,
        clave,
      ),
    () => {
      setAnulando(null);
      return 'Fórmula anulada';
    },
  );
  const calcular = useCambio67(
    (certificationId: string, clave) =>
      contratacionPublicaApi.calcular(contratoId, { certificationId }, clave),
    () => 'Revisión calculada',
  );
  const anularRev = useCambio67(
    (d: { r: RevisionPreciosDto; motivo: string }, clave) =>
      contratacionPublicaApi.anularRevision(
        contratoId,
        d.r.id,
        d.motivo,
        d.r.version,
        clave,
      ),
    () => {
      setAnulandoRev(null);
      return 'Revisión anulada';
    },
  );
  const editar = can('editar', 'contratacion_publica');
  const decidir = can('cambiarEstado', 'contratacion_publica');
  const d = q.data;
  const viva = d?.formulas.find(
    (f) => f.contratoSubcontrataId === null && f.status !== 'anulada',
  );
  return (
    <section className="space-y-3" aria-labelledby="t-revision">
      <h2 id="t-revision" className="text-lg font-semibold">
        Revisión de precios
      </h2>
      <p className="text-sm text-slate-600">
        Kt = fija + Σ coeficiente · índice del mes / índice base. No se revisa
        el primer 20 % ejecutado ni los dos primeros años. La fórmula la pone en
        vigor alguien de dirección que no la preparó; la factura la emite
        alguien distinto de quien calculó.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {d && (
        <>
          {!viva && editar && (
            <button
              type="button"
              className={btnPrimaryCls}
              onClick={() => setFormula('nueva')}
            >
              Nueva fórmula
            </button>
          )}
          <Tabla
            nombre="Fórmulas de revisión"
            columnas={['Referencia', 'Términos', 'Base', 'Estado', 'Acciones']}
          >
            {d.formulas.map((f) => (
              <tr key={f.id} data-testid={`formula-${f.reference}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {f.reference}
                  <span className="block text-xs font-normal text-slate-600">
                    {f.contratoSubcontrataId
                      ? `Traslado a subcontrata (${pctBps(f.transferBps ?? 0)})`
                      : f.kind === 'oficial'
                        ? 'Fórmula oficial'
                        : 'Fórmula pactada'}
                  </span>
                </th>
                <td className={celda}>
                  {pctBps(f.fixedBps)} fija ·{' '}
                  {f.terms
                    .map((t) => `${t.indice} ${pctBps(t.coeficientePb)}`)
                    .join(' · ')}
                </td>
                <td className={celda}>
                  {f.basePeriod}
                  <span className="block text-xs text-slate-600">
                    Desde {f.startDate} · {f.minMonths} meses
                  </span>
                </td>
                <td className={celda}>
                  <Etiqueta {...ESTADO_FORMULA[f.status]} />
                </td>
                <td className={`${celda} space-x-1 whitespace-nowrap`}>
                  {f.status === 'borrador' && editar && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setFormula(f)}
                    >
                      Corregir
                    </button>
                  )}
                  {f.status === 'borrador' && decidir && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      disabled={activar.isPending}
                      onClick={() => activar.mutate(f)}
                    >
                      Poner en vigor
                    </button>
                  )}
                  {f.status !== 'anulada' && decidir && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAnulando(f)}
                    >
                      Anular
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {d.formulas.length === 0 && (
              <SinFilas columnas={5} texto="El contrato no tiene fórmula." />
            )}
          </Tabla>

          {d.pendientes.length > 0 && (
            <div role="status" className="rounded border p-3 text-sm">
              <p className="font-medium">
                Certificaciones sin revisión calculada
              </p>
              <ul className="mt-1 space-y-1">
                {d.pendientes.map((p) => (
                  <li key={p.id} className="flex items-center gap-2">
                    Nº {p.seq} del {p.certDate} ({euros(p.periodAmount)})
                    {editar && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={calcular.isPending}
                        onClick={() => calcular.mutate(p.id)}
                      >
                        Calcular revisión
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Tabla
            nombre="Revisiones calculadas"
            columnas={[
              'Periodo',
              'Revisable',
              'Kt',
              'Importe',
              'Estado',
              'Acciones',
            ]}
          >
            {d.revisiones.map((r) => (
              <tr key={r.id} data-testid={`revision-${r.period}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {r.period}
                  {r.certSubcontrataId && (
                    <span className="block text-xs font-normal text-slate-600">
                      Subcontrata
                    </span>
                  )}
                </th>
                <td className={cifra}>
                  {eurosCentimos(r.revisableCents)}
                  <span className="block text-xs text-slate-600">
                    Sin revisar {eurosCentimos(r.excludedCents)}
                  </span>
                </td>
                <td className={cifra}>
                  {kt67(
                    r.ktMicro,
                    d.formulas.find((f) => f.id === r.formulaId)?.ktDecimals ??
                      6,
                  )}
                </td>
                <td className={cifra}>
                  {eurosCentimos(r.amountCents)}
                  {!r.applies && r.reason && (
                    <span className="block text-xs text-slate-600">
                      {MOTIVO_SIN_REVISION[
                        r.reason as keyof typeof MOTIVO_SIN_REVISION
                      ] ?? r.reason}
                    </span>
                  )}
                </td>
                <td className={celda}>
                  <Etiqueta {...ESTADO_REVISION[r.status]} />
                  {r.provisional && r.status !== 'anulada' && (
                    <span className="block text-xs text-slate-600">
                      Índices provisionales
                    </span>
                  )}
                </td>
                <td className={`${celda} space-x-1 whitespace-nowrap`}>
                  {r.status === 'calculada' &&
                    editar &&
                    r.applies &&
                    r.certificationId && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setFacturando(r)}
                      >
                        Facturar
                      </button>
                    )}
                  {r.status === 'calculada' && editar && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAnulandoRev(r)}
                    >
                      Anular
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {d.revisiones.length === 0 && (
              <SinFilas columnas={6} texto="Todavía no hay revisiones." />
            )}
          </Tabla>
        </>
      )}
      {formula && (
        <FormFormula
          contratoId={contratoId}
          formula={formula === 'nueva' ? null : formula}
          onCerrar={() => setFormula(null)}
        />
      )}
      {anulando && (
        <ModalMotivo
          titulo={`Anular ${anulando.reference}`}
          ocupado={anular.isPending}
          onCerrar={() => setAnulando(null)}
          onEnviar={(motivo) => anular.mutate({ f: anulando, motivo })}
        />
      )}
      {anulandoRev && (
        <ModalMotivo
          titulo={`Anular la revisión de ${anulandoRev.period}`}
          ocupado={anularRev.isPending}
          onCerrar={() => setAnulandoRev(null)}
          onEnviar={(motivo) => anularRev.mutate({ r: anulandoRev, motivo })}
        />
      )}
      {facturando && (
        <FormFactura
          contratoId={contratoId}
          revision={facturando}
          onCerrar={() => setFacturando(null)}
        />
      )}
    </section>
  );
}

const pctTexto = (pb: number) =>
  `${Math.trunc(pb / 100)}${pb % 100 ? `,${String(pb % 100).padStart(2, '0')}` : ''}`;

function FormFormula({
  contratoId,
  formula,
  onCerrar,
}: {
  contratoId: string;
  formula: FormulaRevisionDto | null;
  onCerrar: () => void;
}) {
  const [f, setF] = useState({
    tipo: formula?.kind ?? 'oficial',
    referencia: formula?.reference ?? '',
    terminos:
      formula?.terms
        .map((t) => `${t.indice}; ${pctTexto(t.coeficientePb)}`)
        .join('\n') ?? '',
    fija: pctTexto(formula?.fixedBps ?? 0),
    periodoBase: formula?.basePeriod ?? '',
    fechaFormalizacion: formula?.startDate ?? '',
    notas: formula?.notes ?? '',
  });
  const r = formulaRevisionSchema.safeParse({
    tipo: f.tipo,
    referencia: f.referencia.trim(),
    terminos: terminosDe(f.terminos),
    fijoPb: pbDe(f.fija),
    periodoBase: f.periodoBase,
    fechaFormalizacion: f.fechaFormalizacion,
    ...(formula && {
      mesesMinimos: formula.minMonths,
      minimoEjecutadoPb: formula.minExecutedBps,
      franquiciaPb: formula.franchiseBps,
      decimalesKt: formula.ktDecimals,
      periodosExcluidos: formula.excludedPeriods,
    }),
    notas: f.notas.trim() || null,
  });
  const guardar = useCambio67(
    (d: FormulaRevisionInput, clave) =>
      contratacionPublicaApi.guardarFormula(
        contratoId,
        d,
        clave,
        formula ?? undefined,
      ),
    () => {
      onCerrar();
      return 'Fórmula guardada en borrador';
    },
  );
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ModalFormulario
      titulo={formula ? `Corregir ${formula.reference}` : 'Nueva fórmula'}
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Selector
        etiqueta="Tipo"
        valor={f.tipo}
        onCambio={campo('tipo')}
        opciones={Object.fromEntries(
          TIPOS_FORMULA_REVISION.map((t) => [
            t,
            t === 'oficial' ? 'Oficial' : 'Pactada',
          ]),
        )}
      />
      <Campo
        etiqueta="Referencia"
        valor={f.referencia}
        onCambio={campo('referencia')}
      />
      <Area
        etiqueta="Términos: «índice; porcentaje», uno por línea"
        valor={f.terminos}
        onCambio={campo('terminos')}
      />
      <Campo
        etiqueta="Parte fija (%)"
        valor={f.fija}
        onCambio={campo('fija')}
      />
      <Campo
        etiqueta="Mes base (AAAA-MM)"
        valor={f.periodoBase}
        onCambio={campo('periodoBase')}
      />
      <Campo
        etiqueta="Formalización"
        type="date"
        valor={f.fechaFormalizacion}
        onCambio={campo('fechaFormalizacion')}
      />
      <Area etiqueta="Notas" valor={f.notas} onCambio={campo('notas')} />
      {!r.success && f.terminos && (
        <p className="text-xs text-slate-600">
          Los términos y la parte fija deben sumar 100 %.
        </p>
      )}
    </ModalFormulario>
  );
}

function FormFactura({
  contratoId,
  revision,
  onCerrar,
}: {
  contratoId: string;
  revision: RevisionPreciosDto;
  onCerrar: () => void;
}) {
  const [numero, setNumero] = useState('');
  const [fecha, setFecha] = useState(hoyMadrid());
  const r = facturarRevisionSchema.safeParse({
    invoiceNumber: numero.trim(),
    issueDate: fecha,
  });
  const facturar = useCambio67(
    (d: FacturarRevisionInput, clave) =>
      contratacionPublicaApi.facturar(
        contratoId,
        revision.id,
        d,
        revision.version,
        clave,
      ),
    () => {
      onCerrar();
      return 'Revisión facturada';
    },
  );
  return (
    <ModalFormulario
      titulo={`Facturar la revisión de ${revision.period} (${eurosCentimos(revision.amountCents)})`}
      texto="Emitir factura"
      datos={r.data}
      ocupado={facturar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => facturar.mutate(d)}
    >
      <Campo etiqueta="Número de factura" valor={numero} onCambio={setNumero} />
      <Campo
        etiqueta="Fecha de emisión"
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}

/* ─────────────────────────── garantías ─────────────────────────── */

function Garantias({
  contratoId,
  sesion,
}: {
  contratoId: string;
  sesion: string;
}) {
  const q = useQuery({
    queryKey: ['fase67', 'garantias', sesion, contratoId],
    queryFn: () => contratacionPublicaApi.garantias(contratoId),
    retry: false,
  });
  const g = q.data;
  return (
    <section className="space-y-3" aria-labelledby="t-garantias">
      <h2 id="t-garantias" className="text-lg font-semibold">
        Garantías
      </h2>
      <AvisoError error={q.error} />
      {g && (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            {(
              [
                ['Definitiva exigible (5 %)', g.definitivaExigible],
                ['Cubierta con avales', g.definitivaCubierta],
                ['Falta por cubrir', g.faltaDefinitiva],
                ['Coste de los avales', g.costeAvales],
              ] as const
            ).map(([t, v]) => (
              <div key={t} className="rounded border p-2">
                <dt className="text-slate-600">{t}</dt>
                <dd className="font-medium tabular-nums">{euros(v)}</dd>
              </div>
            ))}
          </dl>
          <Tabla
            nombre="Avales del contrato"
            columnas={['Referencia', 'Tipo', 'Vivo', 'Vence', 'Estado']}
          >
            {g.avales.map((a) => (
              <tr key={a.id}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {a.reference}
                  <span className="block text-xs font-normal text-slate-600">
                    {a.issuer}
                  </span>
                </th>
                <td className={celda}>{a.type.replace(/_/g, ' ')}</td>
                <td className={cifra}>{euros(a.outstandingAmount)}</td>
                <td className={celda}>{a.expiryDate ?? '—'}</td>
                <td className={celda}>{a.status}</td>
              </tr>
            ))}
            {g.avales.length === 0 && (
              <SinFilas columnas={5} texto="Sin avales en este contrato." />
            )}
          </Tabla>
        </>
      )}
    </section>
  );
}

/* ─────────────────────────── intereses de demora ─────────────────────────── */

function Demora({
  contratoId,
  sesion,
}: {
  contratoId: string;
  sesion: string;
}) {
  const { can } = usePermisos();
  const [nueva, setNueva] = useState(false);
  const [cobrando, setCobrando] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['fase67', 'demora', sesion, contratoId],
    queryFn: () => contratacionPublicaApi.demora(contratoId),
    retry: false,
  });
  const cobrar = useCambio67(
    (d: { id: string; version: number; fecha: string }, clave) =>
      contratacionPublicaApi.cobrar(
        contratoId,
        d.id,
        d.fecha,
        d.version,
        clave,
      ),
    () => {
      setCobrando(null);
      return 'Intereses cobrados';
    },
  );
  const editar = can('editar', 'contratacion_publica');
  const actual = q.data?.find((r) => r.id === cobrando);
  return (
    <section className="space-y-3" aria-labelledby="t-demora">
      <h2 id="t-demora" className="text-lg font-semibold">
        Intereses de demora
      </h2>
      <p className="text-sm text-slate-600">
        La Administración aprueba la certificación en 30 días y la paga en otros
        30: el vencimiento se cuenta desde la fecha de la certificación. El
        cobro lo registra alguien distinto de quien reclamó.
      </p>
      {editar && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setNueva(true)}
        >
          Reclamar intereses
        </button>
      )}
      <AvisoError error={q.error} />
      {q.data && (
        <Tabla
          nombre="Reclamaciones de intereses"
          columnas={[
            'Vencimiento',
            'Pago',
            'Días',
            'Principal',
            'Intereses',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.map((r) => (
            <tr key={r.id}>
              <td className={celda}>{r.dueDate}</td>
              <td className={celda}>{r.paymentDate}</td>
              <td className={cifra}>{r.days}</td>
              <td className={cifra}>{eurosCentimos(r.principalCents)}</td>
              <td className={cifra}>
                {eurosCentimos(r.amountCents)}
                <span className="block text-xs text-slate-600">
                  al {pctBps(r.rateBps)}
                </span>
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADO_RECLAMACION[r.status]} />
              </td>
              <td className={celda}>
                {r.status === 'reclamada' && editar && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setCobrando(r.id)}
                  >
                    Cobrar
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={7} texto="Sin reclamaciones." />
          )}
        </Tabla>
      )}
      {nueva && (
        <FormReclamacion
          contratoId={contratoId}
          sesion={sesion}
          onCerrar={() => setNueva(false)}
        />
      )}
      {actual && (
        <ModalFecha
          titulo="Cobro de intereses"
          etiqueta="Fecha de cobro"
          texto="Registrar cobro"
          inicial={hoyMadrid()}
          ocupado={cobrar.isPending}
          onCerrar={() => setCobrando(null)}
          onEnviar={(fecha) =>
            cobrar.mutate({ id: actual.id, version: actual.version, fecha })
          }
        />
      )}
    </section>
  );
}

function FormReclamacion({
  contratoId,
  sesion,
  onCerrar,
}: {
  contratoId: string;
  sesion: string;
  onCerrar: () => void;
}) {
  const facturas = useQuery({
    queryKey: ['fase67', 'facturas-venta', sesion],
    queryFn: () => invoicesApi.list('venta', '', ''),
    retry: false,
  });
  const [f, setF] = useState({
    invoiceId: '',
    fechaCertificacion: '',
    fechaPago: '',
    tipo: '',
  });
  const r = reclamacionDemoraSchema.safeParse({
    invoiceId: f.invoiceId,
    fechaCertificacion: f.fechaCertificacion,
    fechaPago: f.fechaPago,
    tipoPb: pbDe(f.tipo),
  });
  const reclamar = useCambio67(
    (d: ReclamacionDemoraInput, clave) =>
      contratacionPublicaApi.reclamar(contratoId, d, clave),
    () => {
      onCerrar();
      return 'Intereses reclamados';
    },
  );
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ModalFormulario
      titulo="Reclamar intereses de demora"
      texto="Reclamar"
      datos={r.data}
      ocupado={reclamar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => reclamar.mutate(d)}
    >
      <Selector
        etiqueta="Factura pagada tarde"
        valor={f.invoiceId}
        onCambio={campo('invoiceId')}
        vacio="Elige una factura"
        opciones={Object.fromEntries(
          (facturas.data ?? [])
            .filter((i) => i.status === 'pagada')
            .map((i) => [
              i.id,
              `${i.invoiceNumber} · ${i.contactName} · ${i.issueDate}`,
            ]),
        )}
      />
      <Campo
        etiqueta="Fecha de la certificación"
        type="date"
        valor={f.fechaCertificacion}
        onCambio={campo('fechaCertificacion')}
      />
      <Campo
        etiqueta="Fecha de pago"
        type="date"
        valor={f.fechaPago}
        onCambio={campo('fechaPago')}
      />
      <Campo
        etiqueta="Tipo legal de demora (%)"
        valor={f.tipo}
        onCambio={campo('tipo')}
      />
    </ModalFormulario>
  );
}
