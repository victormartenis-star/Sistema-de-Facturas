'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ETAPAS_OPORTUNIDAD,
  NOMBRE_TIPOLOGIA_OBRA,
  oportunidadSchema,
  type EtapaOportunidad,
  type OportunidadInput,
  type TipologiaObra,
  type TipoContratacion,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { comercialApi, contactsApi } from '@/lib/api';
import { centimos68, ETAPA, importe68, pb68 } from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import { pbDe } from '@/lib/revision-precios';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Selector } from '../vinculadas/comunes';
import { useCambio68, type Props68 } from './comunes';
import { Ficha } from './ficha';

const ETAPAS = Object.fromEntries(
  ETAPAS_OPORTUNIDAD.map((e) => [e, ETAPA[e].texto]),
) as Record<EtapaOportunidad, string>;

export function Embudo({ usuario }: Props68) {
  const { can } = usePermisos();
  const [etapa, setEtapa] = useState<EtapaOportunidad | ''>('');
  const [abierta, setAbierta] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  const q = useQuery({
    queryKey: ['fase68', 'oportunidades', usuario.companyId, usuario.id, etapa],
    queryFn: () => comercialApi.oportunidades(etapa ? { etapa } : {}),
    retry: false,
  });
  if (abierta)
    return (
      <Ficha usuario={usuario} id={abierta} onVolver={() => setAbierta(null)} />
    );
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Selector
            etiqueta="Etapa"
            valor={etapa}
            onCambio={setEtapa}
            opciones={ETAPAS}
            vacio="Todas"
          />
        </div>
        {can('crear', 'comercial') && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setCreando(true)}
          >
            Nueva oportunidad
          </button>
        )}
      </div>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Oportunidades"
          columnas={[
            'Código',
            'Oportunidad',
            'Cliente',
            'Etapa',
            'Oferta',
            'Importe',
            'Probabilidad',
            'Ponderado',
            '',
          ]}
        >
          {q.data.map((o) => (
            <tr key={o.id} data-testid={`oportunidad-${o.code}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {o.code}
              </th>
              <td className={celda}>{o.title}</td>
              <td className={celda}>{o.clienteNombre ?? '—'}</td>
              <td className={celda}>
                <Etiqueta {...ETAPA[o.stage]} />
              </td>
              <td className={celda}>
                {o.oferta
                  ? `v${o.oferta.numero} · ${pb68(o.oferta.margenPb)}`
                  : '—'}
              </td>
              <td className={cifra}>{importe68(o.importeCentimos)}</td>
              <td className={cifra}>{pb68(o.probabilityBps)}</td>
              <td className={cifra}>{importe68(o.ponderadoCentimos)}</td>
              <td className={celda}>
                <button
                  type="button"
                  className={btnGhostCls}
                  aria-label={`Abrir ${o.code}`}
                  onClick={() => setAbierta(o.id)}
                >
                  Abrir
                </button>
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={9} texto="Sin oportunidades." />
          )}
        </Tabla>
      )}
      {creando && (
        <FormOportunidad usuario={usuario} onCerrar={() => setCreando(false)} />
      )}
    </>
  );
}

const TIPOLOGIAS = NOMBRE_TIPOLOGIA_OBRA as Record<TipologiaObra, string>;
const CONTRATACION: Record<TipoContratacion, string> = {
  privada: 'Privada',
  publica: 'Pública',
};

export function FormOportunidad({
  usuario,
  onCerrar,
  inicial,
}: Props68 & {
  onCerrar: () => void;
  /** Con oportunidad, corrige; sin ella, da de alta. */
  inicial?: { id: string; version: number; datos: OportunidadInput };
}) {
  const d0 = inicial?.datos;
  const [codigo, setCodigo] = useState(d0?.codigo ?? '');
  const [titulo, setTitulo] = useState(d0?.titulo ?? '');
  const [clienteId, setClienteId] = useState(d0?.clienteId ?? '');
  const [tipologia, setTipologia] = useState<TipologiaObra>(
    d0?.tipologia ?? 'residencial',
  );
  const [contratacion, setContratacion] = useState<TipoContratacion>(
    d0?.contratacion ?? 'privada',
  );
  const [licitacionId, setLicitacionId] = useState(d0?.licitacionId ?? '');
  const [importe, setImporte] = useState(
    d0?.importeEstimadoCentimos
      ? importe68(d0.importeEstimadoCentimos).replace(/\s?€$/, '')
      : '',
  );
  const [probabilidad, setProbabilidad] = useState(
    d0 ? pb68(d0.probabilidadPb).replace(/\s?%$/, '') : '',
  );
  const [fecha, setFecha] = useState(d0?.fechaDecision ?? '');
  const clientes = useQuery({
    queryKey: ['fase68', 'clientes', usuario.companyId],
    queryFn: () => contactsApi.list('', 'cliente'),
    retry: false,
  });
  const licitaciones = useQuery({
    queryKey: ['fase68', 'licitaciones', usuario.companyId, usuario.id],
    queryFn: () => comercialApi.licitaciones(),
    retry: false,
    enabled: contratacion === 'publica',
  });
  const importeC = importe.trim() ? centimos68(importe) : null;
  const r = oportunidadSchema.safeParse({
    codigo: codigo.trim(),
    titulo: titulo.trim(),
    clienteId: clienteId || null,
    tipologia,
    contratacion,
    licitacionId:
      contratacion === 'publica' && licitacionId ? licitacionId : null,
    importeEstimadoCentimos: importe.trim() ? (importeC ?? 'x') : null,
    probabilidadPb: pbDe(probabilidad) ?? -1,
    fechaDecision: fecha || null,
    notas: d0?.notas ?? null,
  });
  const guardar = useCambio68(
    (d: OportunidadInput, clave) =>
      comercialApi.guardarOportunidad(
        d,
        clave,
        inicial && { id: inicial.id, version: inicial.version },
      ),
    () => {
      onCerrar();
      return inicial ? 'Oportunidad corregida' : 'Oportunidad creada';
    },
  );
  const libres = (licitaciones.data ?? []).filter(
    (l) =>
      l.status === 'abierta' &&
      (l.oportunidadId === null || l.id === d0?.licitacionId),
  );
  return (
    <ModalFormulario
      titulo={inicial ? 'Corregir oportunidad' : 'Nueva oportunidad'}
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Campo etiqueta="Código" valor={codigo} onCambio={setCodigo} />
      <Campo etiqueta="Título" valor={titulo} onCambio={setTitulo} />
      <Selector
        etiqueta="Cliente"
        valor={clienteId}
        onCambio={setClienteId}
        opciones={Object.fromEntries(
          (clientes.data ?? []).map((c) => [c.id, c.legalName]),
        )}
        vacio="Sin cliente"
      />
      <Selector
        etiqueta="Tipología"
        valor={tipologia}
        onCambio={setTipologia}
        opciones={TIPOLOGIAS}
      />
      <Selector
        etiqueta="Contratación"
        valor={contratacion}
        onCambio={setContratacion}
        opciones={CONTRATACION}
      />
      {contratacion === 'publica' && (
        <Selector
          etiqueta="Licitación"
          valor={licitacionId}
          onCambio={setLicitacionId}
          opciones={Object.fromEntries(
            libres.map((l) => [l.id, `${l.reference} · ${l.title}`]),
          )}
          vacio="Sin licitación"
        />
      )}
      <Campo
        etiqueta="Importe estimado (€)"
        valor={importe}
        onCambio={setImporte}
      />
      <Campo
        etiqueta="Probabilidad (%)"
        valor={probabilidad}
        onCambio={setProbabilidad}
      />
      <Campo
        etiqueta="Fecha prevista de decisión"
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}
