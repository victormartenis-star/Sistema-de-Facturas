'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  NOMBRE_TIPOLOGIA_OBRA,
  licitacionSchema,
  type LicitacionInput,
  type LicitacionesDto,
  type TipologiaObra,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { comercialApi } from '@/lib/api';
import { centimos68, ETAPA, importe68 } from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';
import { ModalMotivo68, useCambio68, type Props68 } from './comunes';

type Licitacion = LicitacionesDto[number];

export function Licitaciones({ usuario }: Props68) {
  const { can } = usePermisos();
  const [creando, setCreando] = useState(false);
  const [descartando, setDescartando] = useState<Licitacion | null>(null);
  const q = useQuery({
    queryKey: ['fase68', 'licitaciones', usuario.companyId, usuario.id],
    queryFn: () => comercialApi.licitaciones(),
    retry: false,
  });
  const descartar = useCambio68(
    (d: { l: Licitacion; motivo: string }, clave) =>
      comercialApi.descartarLicitacion(d.l.id, d.motivo, d.l.version, clave),
    () => {
      setDescartando(null);
      return 'Licitación descartada';
    },
  );
  const editar = can('editar', 'comercial');
  return (
    <>
      {editar && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Nueva licitación
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Licitaciones públicas"
          columnas={[
            'Expediente',
            'Organismo y objeto',
            'Valor estimado',
            'Plazo',
            'Límite',
            'Clasificación',
            'Garantía provisional',
            'Resultado',
            '',
          ]}
        >
          {q.data.map((l) => (
            <tr key={l.id} data-testid={`licitacion-${l.reference}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {l.reference}
              </th>
              <td className={celda}>
                {l.organism} · {l.title}
              </td>
              <td className={cifra}>{importe68(l.estimatedValueCents)}</td>
              <td className={cifra}>{l.durationMonths} meses</td>
              <td className={celda}>{l.deadline}</td>
              <td className={celda}>
                {l.requiredGroup
                  ? `${l.requiredGroup}-${l.requiredSubgroup}`
                  : 'No exigida'}
              </td>
              <td className={cifra}>
                {importe68(l.provisionalGuaranteeCents)}
              </td>
              <td className={celda}>
                {l.status === 'descartada' ? (
                  <Etiqueta
                    texto="Descartada"
                    clase="bg-slate-100 text-slate-700"
                  />
                ) : l.resultado ? (
                  <Etiqueta {...ETAPA[l.resultado]} />
                ) : (
                  'Sin oportunidad'
                )}
              </td>
              <td className={celda}>
                {editar && l.status === 'abierta' && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setDescartando(l)}
                  >
                    Descartar
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={9} texto="Sin licitaciones registradas." />
          )}
        </Tabla>
      )}
      {creando && <FormLicitacion onCerrar={() => setCreando(false)} />}
      {descartando && (
        <ModalMotivo68
          titulo={`Descartar ${descartando.reference}`}
          texto="Descartar"
          ocupado={descartar.isPending}
          onCerrar={() => setDescartando(null)}
          onEnviar={(motivo) => descartar.mutate({ l: descartando, motivo })}
        />
      )}
    </>
  );
}

function FormLicitacion({ onCerrar }: { onCerrar: () => void }) {
  const [expediente, setExpediente] = useState('');
  const [organismo, setOrganismo] = useState('');
  const [titulo, setTitulo] = useState('');
  const [tipologia, setTipologia] = useState<TipologiaObra>('obra_civil');
  const [valor, setValor] = useState('');
  const [plazo, setPlazo] = useState('');
  const [limite, setLimite] = useState('');
  const [grupo, setGrupo] = useState('');
  const [subgrupo, setSubgrupo] = useState('');
  const [garantia, setGarantia] = useState('');
  const [solvencia, setSolvencia] = useState('');
  const r = licitacionSchema.safeParse({
    expediente: expediente.trim(),
    organismo: organismo.trim(),
    titulo: titulo.trim(),
    tipologia,
    valorEstimadoCentimos: centimos68(valor) ?? 'x',
    plazoMeses: Number(plazo) || 0,
    fechaLimite: limite,
    grupo: grupo.trim().toUpperCase() || null,
    subgrupo: subgrupo.trim() ? Number(subgrupo) : null,
    garantiaProvisionalCentimos: garantia.trim()
      ? (centimos68(garantia) ?? 'x')
      : null,
    solvencia: solvencia.trim() || null,
  });
  const crear = useCambio68(
    (d: LicitacionInput, clave) => comercialApi.crearLicitacion(d, clave),
    () => {
      onCerrar();
      return 'Licitación registrada';
    },
  );
  return (
    <ModalFormulario
      titulo="Nueva licitación"
      texto="Registrar"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <Campo
        etiqueta="Expediente"
        valor={expediente}
        onCambio={setExpediente}
      />
      <Campo etiqueta="Organismo" valor={organismo} onCambio={setOrganismo} />
      <Campo etiqueta="Objeto" valor={titulo} onCambio={setTitulo} />
      <Selector
        etiqueta="Tipología"
        valor={tipologia}
        onCambio={setTipologia}
        opciones={NOMBRE_TIPOLOGIA_OBRA as Record<TipologiaObra, string>}
      />
      <Campo
        etiqueta="Valor estimado sin IVA (€)"
        valor={valor}
        onCambio={setValor}
      />
      <Campo etiqueta="Plazo (meses)" valor={plazo} onCambio={setPlazo} />
      <Campo
        etiqueta="Límite de presentación"
        type="date"
        valor={limite}
        onCambio={setLimite}
      />
      <Campo etiqueta="Grupo exigido (A–K)" valor={grupo} onCambio={setGrupo} />
      <Campo
        etiqueta="Subgrupo exigido"
        valor={subgrupo}
        onCambio={setSubgrupo}
      />
      <Campo
        etiqueta="Garantía provisional (€)"
        valor={garantia}
        onCambio={setGarantia}
      />
      <Area
        etiqueta="Solvencia exigida"
        valor={solvencia}
        onCambio={setSolvencia}
      />
    </ModalFormulario>
  );
}
