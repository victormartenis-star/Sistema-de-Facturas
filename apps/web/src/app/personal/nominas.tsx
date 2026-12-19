'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { NominaDto, UserDto } from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  Modal,
  TableSkeleton,
} from '@/components/ui';
import { personalApi } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import {
  entradaNomina,
  ESTADO_NOMINA,
  filaVacia,
  horasTexto,
  netoDeFila,
  type FilaNomina,
  type FormNomina,
} from '@/lib/personal';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';
import {
  clave58,
  Seccion,
  useCambio58,
  usePlantilla,
  type Props58,
} from './comunes';

/** Nóminas del ejercicio: cabeceras para todos; desglose y altas, administración. */
export function Nominas({
  usuario,
  ejercicio,
  periodo,
}: Props58 & { ejercicio: number; periodo: string }) {
  const { can } = usePermisos();
  const [importando, setImportando] = useState(false);
  const [viendo, setViendo] = useState<string | null>(null);
  const [anulando, setAnulando] = useState<NominaDto | null>(null);
  const q = useQuery({
    queryKey: clave58(usuario, 'nominas', ejercicio),
    queryFn: () => personalApi.nominas({ ejercicio }),
    retry: false,
  });
  const gestiona = can('crear', 'personal_productividad');
  return (
    <Seccion
      titulo={`Nóminas ${ejercicio}`}
      acciones={
        gestiona && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setImportando(true)}
          >
            Importar nómina de {periodo}
          </button>
        )
      }
    >
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Nóminas"
          columnas={[
            'Referencia',
            'Mes',
            'Estado',
            'Personas',
            'Devengado',
            'SS empresa',
            'IRPF',
            'Líquido',
            'Coste',
            'Horas',
            '',
          ]}
        >
          {q.data.items.map((n) => (
            <tr key={n.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {n.referencia}
              </th>
              <td className={celda}>{n.periodo}</td>
              <td className={celda}>
                <Etiqueta {...ESTADO_NOMINA[n.estado]} />
              </td>
              <td className={cifra}>{n.trabajadores}</td>
              <td className={cifra}>{importe68(n.devengadoCentimos)}</td>
              <td className={cifra}>{importe68(n.ssEmpresaCentimos)}</td>
              <td className={cifra}>{importe68(n.irpfCentimos)}</td>
              <td className={cifra}>{importe68(n.netoCentimos)}</td>
              <td className={cifra}>{importe68(n.costeCentimos)}</td>
              <td className={cifra}>{horasTexto(n.horasPagadasCentesimas)}</td>
              <td className={`${celda} whitespace-nowrap`}>
                {gestiona && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    aria-label={`Ver ${n.referencia}`}
                    onClick={() => setViendo(n.id)}
                  >
                    Ver
                  </button>
                )}
                {can('anular', 'personal_productividad') &&
                  n.estado === 'registrada' && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      aria-label={`Anular ${n.referencia}`}
                      onClick={() => setAnulando(n)}
                    >
                      Anular
                    </button>
                  )}
              </td>
            </tr>
          ))}
          {q.data.items.length === 0 && (
            <SinFilas columnas={11} texto="Todavía no hay nóminas." />
          )}
        </Tabla>
      )}
      {importando && (
        <ModalImportar
          usuario={usuario}
          periodo={periodo}
          onCerrar={() => setImportando(false)}
        />
      )}
      {viendo && (
        <ModalDetalle
          usuario={usuario}
          id={viendo}
          onCerrar={() => setViendo(null)}
        />
      )}
      {anulando && (
        <ModalAnular nomina={anulando} onCerrar={() => setAnulando(null)} />
      )}
    </Seccion>
  );
}

const ENCABEZADOS: [keyof FilaNomina, string][] = [
  ['devengado', 'Devengado €'],
  ['ssEmpresa', 'SS empresa €'],
  ['otros', 'Otros gastos sociales €'],
  ['ssTrabajador', 'SS trabajador €'],
  ['irpf', 'IRPF €'],
  ['horasPagadas', 'Horas pagadas'],
  ['horasAusencia', 'Horas de ausencia'],
];

/** Una fila por trabajador de la plantilla calculada; el líquido sale solo. */
function ModalImportar({
  usuario,
  periodo,
  onCerrar,
}: {
  usuario: UserDto;
  periodo: string;
  onCerrar: () => void;
}) {
  const plantilla = usePlantilla(usuario, periodo);
  const trabajadores = plantilla.data?.trabajadores ?? [];
  const [f, setF] = useState<FormNomina>({
    periodo,
    referencia: `NOM-${periodo}`,
    fecha: '',
    notas: '',
  });
  const [filas, setFilas] = useState<Record<string, FilaNomina>>({});
  const fila = (id: string) => filas[id] ?? filaVacia(id);
  const poner = (id: string, k: keyof FilaNomina) => (v: string) =>
    setFilas((x) => ({ ...x, [id]: { ...fila(id), [k]: v } }));
  const nombres = new Map(trabajadores.map((t) => [t.trabajadorId, t.nombre]));
  const { datos, error } = entradaNomina(
    f,
    trabajadores.map((t) => fila(t.trabajadorId)),
    (id) => nombres.get(id) ?? id,
  );
  const registrar = useCambio58(
    (d: NonNullable<typeof datos>, clave) => personalApi.registrar(d, clave),
    (d) => `Nómina ${d.referencia} registrada`,
  );
  return (
    <ModalFormulario
      titulo={`Importar nómina de ${periodo}`}
      texto="Registrar nómina"
      datos={datos}
      ocupado={registrar.isPending}
      onEnviar={(d) => registrar.mutate(d, { onSuccess: onCerrar })}
      onCerrar={onCerrar}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo
          etiqueta="Referencia"
          valor={f.referencia}
          onCambio={(v) => setF((x) => ({ ...x, referencia: v }))}
        />
        <Campo
          etiqueta="Fecha del asiento (opcional)"
          valor={f.fecha}
          onCambio={(v) => setF((x) => ({ ...x, fecha: v }))}
          type="date"
        />
      </div>
      {plantilla.isLoading && <TableSkeleton rows={2} />}
      {plantilla.data && !plantilla.data.calculada && (
        <p role="alert" className="text-sm text-amber-700">
          Calcula antes la plantilla de {periodo}: la nómina se importa por
          trabajador de alta en el mes.
        </p>
      )}
      {trabajadores.length > 0 && (
        <Tabla
          nombre="Líneas de la nómina"
          columnas={['Trabajador', ...ENCABEZADOS.map((e) => e[1]), 'Líquido']}
        >
          {trabajadores.map((t) => {
            const neto = netoDeFila(fila(t.trabajadorId));
            return (
              <tr key={t.trabajadorId}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {t.nombre ?? '—'}
                </th>
                {ENCABEZADOS.map(([k, e]) => (
                  <td key={k} className={celda}>
                    <input
                      aria-label={`${e} de ${t.nombre ?? t.trabajadorId}`}
                      className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm"
                      inputMode="decimal"
                      value={fila(t.trabajadorId)[k]}
                      onChange={(ev) =>
                        poner(t.trabajadorId, k)(ev.target.value)
                      }
                    />
                  </td>
                ))}
                <td className={cifra}>
                  {neto === null ? '—' : importe68(neto)}
                </td>
              </tr>
            );
          })}
        </Tabla>
      )}
      <Area
        etiqueta="Notas (solo las ve administración)"
        valor={f.notas}
        onCambio={(v) => setF((x) => ({ ...x, notas: v }))}
      />
      {error && trabajadores.length > 0 && (
        <p role="status" className="text-sm text-slate-600">
          {error}
        </p>
      )}
      <AvisoError error={registrar.error} />
    </ModalFormulario>
  );
}

/** Desglose por trabajador: datos personales, solo administración. */
function ModalDetalle({
  usuario,
  id,
  onCerrar,
}: {
  usuario: UserDto;
  id: string;
  onCerrar: () => void;
}) {
  const q = useQuery({
    queryKey: clave58(usuario, 'nomina', id),
    queryFn: () => personalApi.nomina(id),
    retry: false,
  });
  // Los nombres, de la plantilla del mismo mes (también solo administración).
  const plantilla = usePlantilla(usuario, q.data?.periodo ?? '');
  const nombre = new Map(
    (plantilla.data?.trabajadores ?? []).map((t) => [t.trabajadorId, t.nombre]),
  );
  return (
    <Modal open title="Detalle de la nómina" onClose={onCerrar}>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={2} />}
      {q.data && (
        <div className="space-y-3 text-sm">
          <p>
            {q.data.referencia} · {q.data.periodo} · asiento del {q.data.fecha}
          </p>
          {q.data.notas && <p>Notas: {q.data.notas}</p>}
          {q.data.motivoAnulacion && (
            <p>Motivo de la anulación: {q.data.motivoAnulacion}</p>
          )}
          <Tabla
            nombre="Desglose por trabajador"
            columnas={[
              'Trabajador',
              'Devengado',
              'SS empresa',
              'IRPF',
              'Líquido',
              'Horas',
            ]}
          >
            {q.data.lineas.map((l) => (
              <tr key={l.trabajadorId}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {nombre.get(l.trabajadorId) ?? l.trabajadorId.slice(0, 8)}
                </th>
                <td className={cifra}>{importe68(l.devengadoCentimos)}</td>
                <td className={cifra}>{importe68(l.ssEmpresaCentimos)}</td>
                <td className={cifra}>{importe68(l.irpfCentimos)}</td>
                <td className={cifra}>{importe68(l.netoCentimos)}</td>
                <td className={cifra}>
                  {horasTexto(l.horasPagadasCentesimas)}
                </td>
              </tr>
            ))}
          </Tabla>
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </Modal>
  );
}

/** Anulación con If-Match; la hace otra persona que quien la registró (SoD). */
function ModalAnular({
  nomina,
  onCerrar,
}: {
  nomina: NominaDto;
  onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const anular = useCambio58(
    (m: string, clave) =>
      personalApi.anular(nomina.id, nomina.version, m, clave),
    () => `Nómina ${nomina.referencia} anulada`,
  );
  const valido = motivo.trim().length >= 10 ? motivo.trim() : null;
  return (
    <ModalFormulario
      titulo={`Anular ${nomina.referencia}`}
      texto="Anular nómina"
      datos={valido}
      ocupado={anular.isPending}
      onEnviar={(m) => anular.mutate(m, { onSuccess: onCerrar })}
      onCerrar={onCerrar}
    >
      <p className="text-sm text-slate-600">
        Se contabiliza el contra-asiento en su fecha y se anula la retención del
        111. La anula una persona distinta de quien la registró.
      </p>
      <Area
        etiqueta="Motivo (mínimo 10 caracteres)"
        valor={motivo}
        onCambio={setMotivo}
      />
      <AvisoError error={anular.error} />
    </ModalFormulario>
  );
}
