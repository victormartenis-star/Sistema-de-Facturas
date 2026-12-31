'use client';

import { hoyMadrid } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { CobroRecibidoDto } from '@erp/shared';
import {
  aplicacionCobrosApi,
  contactsApi,
  formatEur,
  projectsApi,
  treasuryApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import {
  asignacionesDePropuesta,
  centimosATexto,
  puedeCobro,
  totalesAsignacion,
  type AccionCobro,
} from '@/lib/aplicacion-cobros';
import { useAuth } from '@/lib/auth';
import { aEscalado, euros } from '@/lib/facturacion-b2b';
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

const hoy = () => hoyMadrid();
const eur = (centimos: string | bigint) =>
  formatEur(euros(centimos.toString()));
const seccionCls = 'space-y-3 rounded-xl border bg-white p-3 text-sm shadow-sm';

interface LineaForm {
  vencimientoId: string;
  numeroFactura: string;
  pendienteCentimos: string;
  importe: string;
  diferencia: string;
}

/** Euros con coma o punto → céntimos en texto (sin flotantes); '' cuenta como 0. */
const aCentimos = (texto: string) =>
  texto.trim() === '' ? '0' : aEscalado(texto, 2);

/** Opción 1: aplicación de cobros a vencimientos y facturas por obra. */
export default function AplicacionCobrosPage() {
  const { user } = useAuth();
  const { can } = usePermisos();
  // El rol `obra` no entra en la tesorería de cobros (la API responde 403).
  const ver = Boolean(user) && user?.role !== 'obra';
  const puedeCrear = can('crear', 'aplicacion_cobro');
  const puedeAccion = can('cambiarEstado', 'aplicacion_cobro');
  return (
    <div className="space-y-4">
      <PageHeader
        title="Aplicación de cobros"
        subtitle="Reparte cada cobro de cliente entre sus vencimientos (parcial, total o con diferencia admitida), deja el remanente como anticipo y concilia el abono Norma 43."
      />
      {!ver && (
        <ErrorBanner message="Tu perfil no tiene acceso a la aplicación de cobros." />
      )}
      {ver && puedeCrear && <Registro />}
      {ver && <Cobros puedeAccion={puedeAccion} />}
    </div>
  );
}

function Registro() {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [contactId, setContactId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [importe, setImporte] = useState('');
  const [fecha, setFecha] = useState(hoy);
  const [referencia, setReferencia] = useState('');
  const [facturasCitadas, setFacturasCitadas] = useState('');
  const [lineas, setLineas] = useState<LineaForm[]>([]);
  const clave = useRef(nuevoUuid());
  const clientes = useQuery({
    queryKey: ['contacts', 'cliente'],
    queryFn: () => contactsApi.list('', 'cliente'),
  });
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
  });
  const obras = useQuery({
    queryKey: ['projects', 'todas'],
    queryFn: () => projectsApi.list('', ''),
  });
  const importeCentimos = aEscalado(importe, 2);
  const centimos = lineas.map((l) => ({
    vencimientoId: l.vencimientoId,
    importeCentimos: aCentimos(l.importe),
    diferenciaCentimos: aCentimos(l.diferencia),
  }));
  const validas = centimos.every(
    (c) => c.importeCentimos !== null && c.diferenciaCentimos !== null,
  );
  const totales = validas
    ? totalesAsignacion(
        importeCentimos,
        centimos.map((c, i) => ({
          ...lineas[i],
          importeCentimos: c.importeCentimos!,
          diferenciaCentimos: c.diferenciaCentimos!,
        })),
      )
    : null;
  const proponer = useMutation({
    mutationFn: () =>
      aplicacionCobrosApi.propuesta({
        contactId,
        importeCentimos: importeCentimos!,
        obraId: projectId || undefined,
        referencias: facturasCitadas || undefined,
      }),
    onSuccess: (p) =>
      setLineas(
        asignacionesDePropuesta(p).map((a) => ({
          vencimientoId: a.vencimientoId,
          numeroFactura: a.numeroFactura,
          pendienteCentimos: a.pendienteCentimos,
          importe: centimosATexto(a.importeCentimos),
          diferencia: '',
        })),
      ),
    onError: (e) => avisarError(e),
  });
  const registrar = useMutation({
    mutationFn: () =>
      aplicacionCobrosApi.crear(
        {
          contactId,
          bankAccountId,
          projectId: projectId || null,
          fecha,
          importeCentimos: importeCentimos!,
          referencia: referencia || null,
          asignaciones: centimos
            .filter(
              (c) =>
                BigInt(c.importeCentimos!) + BigInt(c.diferenciaCentimos!) > 0n,
            )
            .map((c) => ({
              vencimientoId: c.vencimientoId,
              importeCentimos: c.importeCentimos!,
              diferenciaCentimos: c.diferenciaCentimos!,
            })),
        },
        clave.current,
      ),
    onSuccess: () => {
      clave.current = nuevoUuid();
      setLineas([]);
      setImporte('');
      setReferencia('');
      toast('Cobro registrado en borrador');
      void qc.invalidateQueries({ queryKey: ['aplicacion-cobros'] });
    },
    onError: (e) => avisarError(e),
  });
  const listo =
    Boolean(contactId && bankAccountId && importeCentimos) &&
    importeCentimos !== '0';
  const editar = (i: number, campo: 'importe' | 'diferencia', v: string) =>
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [campo]: v } : l)));
  return (
    <section aria-label="Registrar cobro" className={seccionCls}>
      <h2 className="font-semibold">Registrar cobro</h2>
      {(clientes.isError || cuentas.isError) && (
        <ErrorBanner message="No se pudieron cargar clientes o cuentas" />
      )}
      <div className="flex flex-wrap items-end gap-2">
        <select
          aria-label="Cliente del cobro"
          className={selectCls}
          value={contactId}
          onChange={(e) => {
            setContactId(e.target.value);
            setLineas([]);
          }}
        >
          <option value="">Cliente…</option>
          {(clientes.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </select>
        <select
          aria-label="Cuenta bancaria"
          className={selectCls}
          value={bankAccountId}
          onChange={(e) => setBankAccountId(e.target.value)}
        >
          <option value="">Cuenta…</option>
          {(cuentas.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Obra del cobro"
          className={selectCls}
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setLineas([]);
          }}
        >
          <option value="">Sin obra (cualquiera accesible)</option>
          {(obras.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Importe del cobro (€)"
          className={inputCls}
          inputMode="decimal"
          value={importe}
          onChange={(e) => setImporte(e.target.value)}
        />
        <input
          aria-label="Fecha del cobro"
          type="date"
          className={inputCls}
          max={hoy()}
          value={fecha}
          onChange={(e) => setFecha(e.target.value)}
        />
        <input
          aria-label="Referencia del cobro"
          className={inputCls}
          value={referencia}
          onChange={(e) => setReferencia(e.target.value)}
        />
        <input
          aria-label="Facturas citadas"
          className={inputCls}
          placeholder="FV-1, FV-2"
          value={facturasCitadas}
          onChange={(e) => setFacturasCitadas(e.target.value)}
        />
        <button
          type="button"
          className={btnGhostCls}
          disabled={!listo || proponer.isPending}
          onClick={() => proponer.mutate()}
        >
          Proponer reparto
        </button>
      </div>
      {lineas.length > 0 && (
        <table className="w-full text-left" aria-label="Asignaciones">
          <thead>
            <tr>
              <th>Factura</th>
              <th>Pendiente</th>
              <th>Importe (€)</th>
              <th>Diferencia (€)</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((l, i) => (
              <tr key={l.vencimientoId}>
                <td>{l.numeroFactura}</td>
                <td>{eur(l.pendienteCentimos)}</td>
                <td>
                  <input
                    aria-label={`Importe de ${l.numeroFactura}`}
                    className={inputCls}
                    inputMode="decimal"
                    value={l.importe}
                    onChange={(e) => editar(i, 'importe', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Diferencia de ${l.numeroFactura}`}
                    className={inputCls}
                    inputMode="decimal"
                    value={l.diferencia}
                    onChange={(e) => editar(i, 'diferencia', e.target.value)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {listo && (
        <p aria-label="Totales del cobro">
          {totales
            ? `Aplicado ${eur(totales.aplicado)} · Diferencias ${eur(totales.diferencias)} · Remanente ${eur(totales.remanente)}`
            : 'Revisa los importes: solo céntimos enteros'}
          {totales && totales.remanente < 0n && ' · supera el cobro'}
        </p>
      )}
      <button
        type="button"
        className={btnPrimaryCls}
        disabled={
          !listo || !totales || totales.remanente < 0n || registrar.isPending
        }
        onClick={() => registrar.mutate()}
      >
        Registrar cobro
      </button>
    </section>
  );
}

function Cobros({ puedeAccion }: { puedeAccion: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [motivo, setMotivo] = useState('');
  const claves = useRef(new Map<string, string>());
  const clave = (k: string) => {
    if (!claves.current.has(k)) claves.current.set(k, nuevoUuid());
    return claves.current.get(k)!;
  };
  const cobros = useQuery({
    queryKey: ['aplicacion-cobros'],
    queryFn: () => aplicacionCobrosApi.cobros(),
  });
  const accion = useMutation({
    mutationFn: ({ c, a }: { c: CobroRecibidoDto; a: AccionCobro }) => {
      if (!puedeCobro(c, a, puedeAccion))
        throw new Error('Acción no disponible');
      return aplicacionCobrosApi.accion(
        c.id,
        a,
        c.version,
        clave(`${c.id}:${a}:${c.version}`),
        a === 'revertir' ? { motivo } : undefined,
      );
    },
    onSuccess: (c) => {
      toast(`Cobro ${c.estado}`);
      setMotivo('');
      void qc.invalidateQueries({ queryKey: ['aplicacion-cobros'] });
    },
    onError: (e) => avisarError(e),
  });
  return (
    <section aria-label="Cobros recibidos" className={seccionCls}>
      <h2 className="font-semibold">Cobros recibidos</h2>
      {cobros.isError && <ErrorBanner message={cobros.error.message} />}
      {puedeAccion && (
        <input
          aria-label="Motivo de reversión"
          className={inputCls}
          placeholder="Motivo (mín. 5 caracteres)"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
      )}
      <table className="w-full text-left">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Estado</th>
            <th>Importe</th>
            <th>Aplicado</th>
            <th>Remanente</th>
            <th>Facturas</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(cobros.data ?? []).map((c) => (
            <tr key={c.id} data-cobro-id={c.id} className="border-t">
              <td>{c.fecha}</td>
              <td>{c.estado}</td>
              <td>{eur(c.importeCentimos)}</td>
              <td>{eur(c.aplicadoCentimos)}</td>
              <td>{eur(c.remanenteCentimos)}</td>
              <td>
                {c.asignaciones
                  .map(
                    (a) =>
                      `${a.numeroFactura} ${eur(a.importeCentimos)} (pte. ${eur(a.pendienteRestanteCentimos)})`,
                  )
                  .join(' · ')}
              </td>
              <td className="space-x-1 whitespace-nowrap">
                {puedeCobro(c, 'aplicar', puedeAccion) && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ c, a: 'aplicar' })}
                  >
                    Aplicar
                  </button>
                )}
                {puedeCobro(c, 'anular', puedeAccion) && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ c, a: 'anular' })}
                  >
                    Anular
                  </button>
                )}
                {puedeCobro(c, 'revertir', puedeAccion) && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={accion.isPending || motivo.trim().length < 5}
                    onClick={() => accion.mutate({ c, a: 'revertir' })}
                  >
                    Revertir
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
