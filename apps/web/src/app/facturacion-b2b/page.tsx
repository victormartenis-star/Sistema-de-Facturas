'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  FACTURAE_REASON_CODES,
  RECTIFICATION_MOTIVES,
  TIPOS_IVA_B2B_BP,
  allowedFacturaeReasonCodes,
  type ClaseRectificacionB2b,
  type FacturaB2bDto,
  type LineaB2bInput,
  type RectificationMotive,
  type TransporteDto,
} from '@erp/shared';
import {
  contactsApi,
  facturacionB2bApi,
  formatEur,
  projectsApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import {
  aEscalado,
  euros,
  puedeEmitirFacturaB2b,
  puedeRectificarFacturaB2b,
  puedeTransporte,
  type AccionTransporte,
} from '@/lib/facturacion-b2b';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  selectCls,
} from '@/components/ui';

const hoy = () => new Date().toISOString().slice(0, 10);
const eur = (centimos: string) => formatEur(euros(centimos));
const seccionCls = 'space-y-3 rounded-xl border bg-white p-3 text-sm shadow-sm';

/** Clave de idempotencia estable por acción y versión (reintentos seguros). */
function useClaves() {
  const claves = useRef(new Map<string, string>());
  return (k: string) => {
    if (!claves.current.has(k)) claves.current.set(k, nuevoUuid());
    return claves.current.get(k)!;
  };
}

/** Fase 37: series de facturación, facturas B2B y transporte fiscal. */
export default function FacturacionB2bPage() {
  const { user } = useAuth();
  // El rol `obra` opera transportes de sus obras, pero no ve la facturación.
  const verFacturas = user?.role !== 'obra';
  return (
    <div className="space-y-4">
      <PageHeader
        title="Facturación B2B y transporte fiscal"
        subtitle="Series sin huecos, facturas B2B con ISP y retención, rectificativas R1-R4 y cartas de porte vinculadas a obra y factura."
      />
      {verFacturas && <Series />}
      {verFacturas && <Facturas />}
      <Transportes verFacturas={verFacturas} />
    </div>
  );
}

function Series() {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [codigo, setCodigo] = useState('');
  const [nombre, setNombre] = useState('');
  const [rectificativa, setRectificativa] = useState(false);
  const clave = useRef(nuevoUuid());
  const puedeCrear = can('crear', 'factura_b2b');
  const series = useQuery({
    queryKey: ['facturacion-b2b', 'series'],
    queryFn: facturacionB2bApi.series,
  });
  const crear = useMutation({
    mutationFn: async () => {
      if (!puedeCrear || !codigo || !nombre) return null;
      return facturacionB2bApi.crearSerie(
        { codigo, nombre, prefijo: codigo, rectificativa },
        clave.current,
      );
    },
    onSuccess: (s) => {
      if (!s) return;
      clave.current = nuevoUuid();
      setCodigo('');
      setNombre('');
      toast(`Serie ${s.codigo} creada`);
      void qc.invalidateQueries({ queryKey: ['facturacion-b2b'] });
    },
    onError: (e) => avisarError(e),
  });
  return (
    <section aria-label="Series de facturación" className={seccionCls}>
      <h2 className="font-semibold">Series de facturación</h2>
      {series.isError && <ErrorBanner message={series.error.message} />}
      <ul className="flex flex-wrap gap-2">
        {(series.data ?? []).map((s) => (
          <li key={s.id} className="rounded border px-2 py-1">
            {s.codigo} · {s.nombre}
            {s.rectificativa ? ' (rectificativa)' : ''}
          </li>
        ))}
      </ul>
      {puedeCrear && (
        <div className="flex flex-wrap items-end gap-2">
          <input
            aria-label="Código de serie"
            className={inputCls}
            placeholder="FB"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.toUpperCase())}
          />
          <input
            aria-label="Nombre de serie"
            className={inputCls}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
          />
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={rectificativa}
              onChange={(e) => setRectificativa(e.target.checked)}
            />
            Rectificativa
          </label>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={crear.isPending || !codigo || !nombre}
            onClick={() => crear.mutate()}
          >
            Crear serie
          </button>
        </div>
      )}
    </section>
  );
}

interface LineaForm {
  descripcion: string;
  cantidad: string;
  precio: string;
  tipoIvaBp: number;
}
const lineaVacia = (): LineaForm => ({
  descripcion: '',
  cantidad: '1',
  precio: '',
  tipoIvaBp: 2100,
});

/** Línea de formulario → contrato (milésimas y diezmilésimas en texto). */
function aLinea(
  l: LineaForm,
  projectId: string,
  negativo = false,
): LineaB2bInput | null {
  const cantidadMilesimas = aEscalado(l.cantidad, 3, { negativo });
  const precioDiezmilesimas = aEscalado(l.precio, 4);
  if (!l.descripcion.trim() || !cantidadMilesimas || !precioDiezmilesimas)
    return null;
  return {
    descripcion: l.descripcion,
    cantidadMilesimas,
    precioDiezmilesimas,
    tipoIvaBp: l.tipoIvaBp,
    projectId,
  };
}

function CamposLinea({
  linea,
  onChange,
}: {
  linea: LineaForm;
  onChange: (l: LineaForm) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <input
        aria-label="Descripción de la línea"
        className={inputCls}
        value={linea.descripcion}
        onChange={(e) => onChange({ ...linea, descripcion: e.target.value })}
      />
      <input
        aria-label="Cantidad"
        className={inputCls}
        inputMode="decimal"
        value={linea.cantidad}
        onChange={(e) => onChange({ ...linea, cantidad: e.target.value })}
      />
      <input
        aria-label="Precio unitario (€)"
        className={inputCls}
        inputMode="decimal"
        value={linea.precio}
        onChange={(e) => onChange({ ...linea, precio: e.target.value })}
      />
      <select
        aria-label="Tipo de IVA"
        className={selectCls}
        value={linea.tipoIvaBp}
        onChange={(e) =>
          onChange({ ...linea, tipoIvaBp: Number(e.target.value) })
        }
      >
        {TIPOS_IVA_B2B_BP.map((t) => (
          <option key={t} value={t}>
            {t / 100} %
          </option>
        ))}
      </select>
    </div>
  );
}

function Facturas() {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaves();
  const claveCrear = useRef(nuevoUuid());
  const [serieId, setSerieId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [obraId, setObraId] = useState('');
  const [isp, setIsp] = useState(false);
  const [retencion, setRetencion] = useState('0');
  const [linea, setLinea] = useState<LineaForm>(lineaVacia);
  const [rectificando, setRectificando] = useState<string | null>(null);
  const puedeCrear = can('crear', 'factura_b2b');
  const puedeEmitir = can('cambiarEstado', 'factura_b2b');
  const puedeAnular = can('anular', 'factura_b2b');
  const puedeRectificar = can('rectificar', 'factura_b2b');
  const facturas = useQuery({
    queryKey: ['facturacion-b2b', 'facturas'],
    queryFn: facturacionB2bApi.facturas,
  });
  const series = useQuery({
    queryKey: ['facturacion-b2b', 'series'],
    queryFn: facturacionB2bApi.series,
  });
  const clientes = useQuery({
    queryKey: ['contacts', 'cliente'],
    queryFn: () => contactsApi.list('', 'cliente'),
    enabled: puedeCrear,
  });
  // Solo obras accesibles (getObrasAccesibles en la API).
  const obras = useQuery({
    queryKey: ['projects', 'facturacion-b2b'],
    queryFn: () => projectsApi.list('', ''),
    enabled: puedeCrear,
  });
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['facturacion-b2b'] });
  const retencionBp = aEscalado(retencion, 2);
  const lineaLista = obraId ? aLinea(linea, obraId) : null;
  const crear = useMutation({
    mutationFn: async () => {
      if (!puedeCrear || !serieId || !clienteId || !lineaLista || !retencionBp)
        return null;
      return facturacionB2bApi.crearFactura(
        {
          serieId,
          contactId: clienteId,
          fechaEmision: hoy(),
          isp,
          retencionBp: Number(retencionBp),
          lineas: [lineaLista],
        },
        claveCrear.current,
      );
    },
    onSuccess: (f) => {
      if (!f) return;
      claveCrear.current = nuevoUuid();
      setLinea(lineaVacia());
      toast('Factura B2B en borrador');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: async ({
      f,
      tipo,
    }: {
      f: FacturaB2bDto;
      tipo: 'emitir' | 'anular';
    }) => {
      const permitido = tipo === 'emitir' ? puedeEmitir : puedeAnular;
      if (!puedeEmitirFacturaB2b(f, permitido)) return null;
      return facturacionB2bApi.accionFactura(
        f.id,
        tipo,
        f.version,
        clave(`${f.id}:${tipo}:${f.version}`),
      );
    },
    onSuccess: (f) => {
      if (!f) return;
      toast(
        f.estado === 'emitida'
          ? `Factura ${f.numero} emitida`
          : 'Borrador anulado',
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ordinarias = (series.data ?? []).filter(
    (s) => s.activa && !s.rectificativa,
  );
  return (
    <section aria-label="Facturas B2B" className={seccionCls}>
      <h2 className="font-semibold">Facturas B2B</h2>
      <p className="text-xs text-gray-700">
        Al emitir se asigna el número de la serie, se genera la factura de
        venta, sus vencimientos y el asiento. Una emitida no se edita: se
        rectifica.
      </p>
      {facturas.isError && <ErrorBanner message={facturas.error.message} />}
      {puedeCrear && (
        <div className="space-y-2 rounded-lg border p-2">
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Serie"
              className={selectCls}
              value={serieId}
              onChange={(e) => setSerieId(e.target.value)}
            >
              <option value="">Serie</option>
              {ordinarias.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.codigo}
                </option>
              ))}
            </select>
            <select
              aria-label="Cliente"
              className={selectCls}
              value={clienteId}
              onChange={(e) => setClienteId(e.target.value)}
            >
              <option value="">Cliente</option>
              {(clientes.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </select>
            <select
              aria-label="Obra de la factura"
              className={selectCls}
              value={obraId}
              onChange={(e) => setObraId(e.target.value)}
            >
              <option value="">Obra</option>
              {(obras.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={isp}
                onChange={(e) => setIsp(e.target.checked)}
              />
              Inversión del sujeto pasivo
            </label>
            <input
              aria-label="Retención (%)"
              className={inputCls}
              inputMode="decimal"
              value={retencion}
              onChange={(e) => setRetencion(e.target.value)}
            />
          </div>
          <CamposLinea linea={linea} onChange={setLinea} />
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={
              crear.isPending ||
              !serieId ||
              !clienteId ||
              !lineaLista ||
              !retencionBp
            }
            onClick={() => crear.mutate()}
          >
            Crear borrador
          </button>
        </div>
      )}
      <table className="w-full">
        <thead>
          <tr className="text-left text-xs text-gray-600">
            <th className="p-2">Número</th>
            <th className="p-2">Estado</th>
            <th className="p-2 text-right">Base</th>
            <th className="p-2 text-right">IVA</th>
            <th className="p-2 text-right">Total</th>
            <th className="p-2 text-right">Líquido</th>
            <th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {(facturas.data ?? []).map((f) => (
            <tr
              key={f.id}
              data-factura-id={f.id}
              className="border-t align-top"
            >
              <td className="p-2">
                {f.numero ?? 'Borrador'}
                {f.rectificaId && (
                  <span className="block text-xs text-gray-600">
                    Rectificativa {f.claseRectificacion} ·{' '}
                    {f.motivoRectificacion}
                  </span>
                )}
              </td>
              <td className="p-2">{f.estado}</td>
              <td className="p-2 text-right">{eur(f.baseCentimos)}</td>
              <td className="p-2 text-right">
                {f.isp
                  ? `ISP (${eur(f.ivaAutorrepercutidoCentimos)})`
                  : eur(f.ivaCentimos)}
              </td>
              <td className="p-2 text-right">{eur(f.totalCentimos)}</td>
              <td className="p-2 text-right">{eur(f.liquidoCentimos)}</td>
              <td className="space-x-1 p-2 text-right">
                {puedeEmitirFacturaB2b(f, puedeEmitir) && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ f, tipo: 'emitir' })}
                  >
                    Emitir
                  </button>
                )}
                {puedeEmitirFacturaB2b(f, puedeAnular) && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ f, tipo: 'anular' })}
                  >
                    Anular borrador
                  </button>
                )}
                {puedeRectificarFacturaB2b(f, puedeRectificar) && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() =>
                      setRectificando((r) => (r === f.id ? null : f.id))
                    }
                  >
                    Rectificar
                  </button>
                )}
                {rectificando === f.id &&
                  puedeRectificarFacturaB2b(f, puedeRectificar) && (
                    <Rectificar
                      factura={f}
                      onHecho={() => {
                        setRectificando(null);
                        refrescar();
                      }}
                    />
                  )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Rectificar({
  factura,
  onHecho,
}: {
  factura: FacturaB2bDto;
  onHecho: () => void;
}) {
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useRef(nuevoUuid());
  const [clase, setClase] = useState<ClaseRectificacionB2b>('diferencias');
  const [serieId, setSerieId] = useState('');
  const [motivo, setMotivo] = useState('');
  const [motivoRect, setMotivoRect] = useState<RectificationMotive>('R1');
  const [codigo, setCodigo] = useState('');
  const [linea, setLinea] = useState<LineaForm>({
    ...lineaVacia(),
    cantidad: '-1',
  });
  const permitido = can('rectificar', 'factura_b2b');
  const series = useQuery({
    queryKey: ['facturacion-b2b', 'series'],
    queryFn: facturacionB2bApi.series,
  });
  const obra = factura.lineas.find((l) => l.projectId)?.projectId ?? '';
  const lineaLista = aLinea(linea, obra, true);
  const codigos = allowedFacturaeReasonCodes(motivoRect);
  const rectificar = useMutation({
    mutationFn: async () => {
      if (!puedeRectificarFacturaB2b(factura, permitido) || !serieId || !codigo)
        return null;
      if (clase === 'diferencias' && !lineaLista) return null;
      return facturacionB2bApi.rectificar(
        factura.id,
        factura.version,
        {
          clase,
          serieId,
          fechaEmision: hoy(),
          motivo,
          motivoRectificacion: motivoRect,
          codigoFacturae: codigo,
          ...(clase === 'diferencias' &&
            lineaLista && { lineas: [lineaLista] }),
        },
        clave.current,
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      toast('Rectificativa en borrador');
      onHecho();
    },
    onError: (e) => avisarError(e, onHecho),
  });
  return (
    <div
      role="group"
      aria-label="Rectificación"
      className="mt-2 space-y-2 rounded-lg border p-2 text-left"
    >
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Clase de rectificación"
          className={selectCls}
          value={clase}
          onChange={(e) => setClase(e.target.value as ClaseRectificacionB2b)}
        >
          <option value="diferencias">Por diferencias</option>
          <option value="total">Total</option>
        </select>
        <select
          aria-label="Serie rectificativa"
          className={selectCls}
          value={serieId}
          onChange={(e) => setSerieId(e.target.value)}
        >
          <option value="">Serie rectificativa</option>
          {(series.data ?? [])
            .filter((s) => s.activa && s.rectificativa)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.codigo}
              </option>
            ))}
        </select>
        <select
          aria-label="Motivo R1-R4"
          className={selectCls}
          value={motivoRect}
          onChange={(e) => {
            setMotivoRect(e.target.value as RectificationMotive);
            setCodigo('');
          }}
        >
          {RECTIFICATION_MOTIVES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          aria-label="Código Facturae"
          className={selectCls}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
        >
          <option value="">Código Facturae</option>
          {codigos.map((c) => (
            <option key={c} value={c}>
              {c} · {FACTURAE_REASON_CODES[c]}
            </option>
          ))}
        </select>
        <input
          aria-label="Motivo de la rectificación"
          className={inputCls}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>
      {clase === 'diferencias' && (
        <CamposLinea linea={linea} onChange={setLinea} />
      )}
      <button
        type="button"
        className={btnPrimaryCls}
        disabled={
          rectificar.isPending ||
          !serieId ||
          !codigo ||
          motivo.trim().length < 5 ||
          (clase === 'diferencias' && !lineaLista)
        }
        onClick={() => rectificar.mutate()}
      >
        Crear rectificativa
      </button>
    </div>
  );
}

function Transportes({ verFacturas }: { verFacturas: boolean }) {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaves();
  const claveCrear = useRef(nuevoUuid());
  const [obraId, setObraId] = useState('');
  const [form, setForm] = useState({
    cargadorNombre: '',
    cargadorNif: '',
    transportistaId: '',
    consignatarioId: '',
    matricula: '',
    origenDireccion: '',
    origenCp: '',
    destinoDireccion: '',
    destinoCp: '',
    mercancia: '',
    toneladas: '',
    kilos: '',
    valor: '',
  });
  const [fechaEntrega, setFechaEntrega] = useState(hoy);
  const [motivo, setMotivo] = useState('');
  const [facturaId, setFacturaId] = useState('');
  const puedeOperar = can('crear', 'transporte_fiscal');
  const puedeFinanciero = can('cambiarEstado', 'factura_b2b');
  const obras = useQuery({
    queryKey: ['projects', 'facturacion-b2b'],
    queryFn: () => projectsApi.list('', ''),
  });
  const contactos = useQuery({
    queryKey: ['contacts', 'todos'],
    queryFn: () => contactsApi.list('', ''),
    enabled: puedeOperar,
  });
  const transportes = useQuery({
    queryKey: ['facturacion-b2b', 'transportes', obraId],
    queryFn: () => facturacionB2bApi.transportes(obraId),
    enabled: Boolean(obraId),
  });
  const facturas = useQuery({
    queryKey: ['facturacion-b2b', 'facturas'],
    queryFn: facturacionB2bApi.facturas,
    enabled: verFacturas && puedeFinanciero,
  });
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['facturacion-b2b'] });
  const campo = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [k]: e.target.value })),
  });
  const cantidad = aEscalado(form.toneladas, 3);
  const peso = aEscalado(form.kilos, 3);
  const valor = aEscalado(form.valor, 2);
  const crear = useMutation({
    mutationFn: async () => {
      if (!puedeOperar || !obraId || !cantidad || !peso || !valor) return null;
      return facturacionB2bApi.crearTransporte(
        {
          projectId: obraId,
          cargadorNombre: form.cargadorNombre,
          cargadorNif: form.cargadorNif,
          transportistaId: form.transportistaId,
          consignatarioId: form.consignatarioId,
          matricula: form.matricula,
          origenDireccion: form.origenDireccion,
          origenCp: form.origenCp,
          destinoDireccion: form.destinoDireccion,
          destinoCp: form.destinoCp,
          fechaCarga: hoy(),
          lineas: [
            {
              descripcion: form.mercancia,
              cantidadMilesimas: cantidad,
              unidad: 't',
              pesoGramos: peso,
              valorCentimos: valor,
            },
          ],
        },
        claveCrear.current,
      );
    },
    onSuccess: (t) => {
      if (!t) return;
      claveCrear.current = nuevoUuid();
      toast('Transporte registrado en borrador');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: async ({
      t,
      tipo,
    }: {
      t: TransporteDto;
      tipo: AccionTransporte;
    }) => {
      const permitido =
        tipo === 'anular' || tipo === 'vincular'
          ? puedeFinanciero
          : puedeOperar;
      if (!puedeTransporte(t, tipo, permitido)) return null;
      const datos: Record<string, string> | undefined =
        tipo === 'entregar'
          ? { fechaEntrega }
          : tipo === 'anular'
            ? { motivo }
            : tipo === 'vincular'
              ? { facturaB2bId: facturaId }
              : undefined;
      return facturacionB2bApi.accionTransporte(
        t.id,
        tipo === 'vincular' ? 'vincular-factura' : tipo,
        t.version,
        clave(`${t.id}:${tipo}:${t.version}`),
        datos,
      );
    },
    onSuccess: (t) => {
      if (!t) return;
      toast(`Transporte ${t.numero ?? ''} ${t.estado} · ${t.estadoFiscal}`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const emitidas = (facturas.data ?? []).filter(
    (f) => f.estado === 'emitida' && !f.rectificaId,
  );
  const listo =
    Boolean(obraId && cantidad && peso && valor && form.mercancia) &&
    Boolean(form.transportistaId && form.consignatarioId && form.matricula);
  return (
    <section aria-label="Transporte fiscal" className={seccionCls}>
      <h2 className="font-semibold">Transporte fiscal (carta de porte)</h2>
      <select
        aria-label="Obra del transporte"
        className={selectCls}
        value={obraId}
        onChange={(e) => setObraId(e.target.value)}
      >
        <option value="">Selecciona una obra</option>
        {(obras.data ?? []).map((o) => (
          <option key={o.id} value={o.id}>
            {o.code} · {o.name}
          </option>
        ))}
      </select>
      {transportes.isError && (
        <ErrorBanner message={transportes.error.message} />
      )}
      {obraId && puedeOperar && (
        <div className="grid gap-2 rounded-lg border p-2 md:grid-cols-3">
          <input
            aria-label="Cargador"
            className={inputCls}
            {...campo('cargadorNombre')}
          />
          <input
            aria-label="NIF del cargador"
            className={inputCls}
            {...campo('cargadorNif')}
          />
          <select
            aria-label="Transportista"
            className={selectCls}
            {...campo('transportistaId')}
          >
            <option value="">Transportista</option>
            {(contactos.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </select>
          <select
            aria-label="Destinatario"
            className={selectCls}
            {...campo('consignatarioId')}
          >
            <option value="">Destinatario</option>
            {(contactos.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </select>
          <input
            aria-label="Matrícula"
            className={inputCls}
            {...campo('matricula')}
          />
          <input
            aria-label="Origen"
            className={inputCls}
            {...campo('origenDireccion')}
          />
          <input
            aria-label="CP de origen"
            className={inputCls}
            {...campo('origenCp')}
          />
          <input
            aria-label="Destino"
            className={inputCls}
            {...campo('destinoDireccion')}
          />
          <input
            aria-label="CP de destino"
            className={inputCls}
            {...campo('destinoCp')}
          />
          <input
            aria-label="Mercancía"
            className={inputCls}
            {...campo('mercancia')}
          />
          <input
            aria-label="Toneladas"
            className={inputCls}
            {...campo('toneladas')}
          />
          <input
            aria-label="Peso (kg)"
            className={inputCls}
            {...campo('kilos')}
          />
          <input
            aria-label="Valor de la mercancía (€)"
            className={inputCls}
            {...campo('valor')}
          />
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={crear.isPending || !listo}
            onClick={() => crear.mutate()}
          >
            Registrar transporte
          </button>
        </div>
      )}
      {obraId && (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Fecha de entrega"
            type="date"
            className={inputCls}
            value={fechaEntrega}
            onChange={(e) => setFechaEntrega(e.target.value)}
          />
          {puedeFinanciero && (
            <>
              <input
                aria-label="Motivo de anulación"
                className={inputCls}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
              <select
                aria-label="Factura B2B a vincular"
                className={selectCls}
                value={facturaId}
                onChange={(e) => setFacturaId(e.target.value)}
              >
                <option value="">Factura B2B</option>
                {emitidas.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.numero}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      )}
      <ul className="space-y-2">
        {(transportes.data ?? []).map((t) => (
          <li
            key={t.id}
            data-transporte-id={t.id}
            className="rounded-lg border p-2"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <span>
                {t.numero ?? 'Borrador'} · {t.matricula} · {t.origenCp} →{' '}
                {t.destinoCp} · {eur(t.valorMercanciaCentimos)}
              </span>
              <span>
                {t.estado} · {t.estadoFiscal}
              </span>
            </div>
            <div className="mt-1 space-x-1">
              {puedeTransporte(t, 'expedir', puedeOperar) && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={accion.isPending}
                  onClick={() => accion.mutate({ t, tipo: 'expedir' })}
                >
                  Expedir
                </button>
              )}
              {puedeTransporte(t, 'entregar', puedeOperar) && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={accion.isPending || !fechaEntrega}
                  onClick={() => accion.mutate({ t, tipo: 'entregar' })}
                >
                  Marcar entregado
                </button>
              )}
              {puedeTransporte(t, 'vincular', puedeFinanciero) && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={accion.isPending || !facturaId}
                  onClick={() => accion.mutate({ t, tipo: 'vincular' })}
                >
                  Vincular factura
                </button>
              )}
              {puedeTransporte(t, 'anular', puedeFinanciero) && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={accion.isPending || motivo.trim().length < 5}
                  onClick={() => accion.mutate({ t, tipo: 'anular' })}
                >
                  Anular transporte
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
