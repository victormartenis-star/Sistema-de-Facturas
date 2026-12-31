'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAvisarError } from '@/components/toast';
import { fieldCls, labelCls, TableSkeleton } from '@/components/ui';
import { sociedadesApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { usePermisos } from '@/lib/permisos';
import { importeOCero } from '@/lib/resultado';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Avisos, FormularioDecisiones, Liquidacion } from './comunes';

const MESES = Array.from({ length: 12 }, (_, i) => ({
  mes: i + 1,
  texto: new Intl.DateTimeFormat('es-ES', {
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2000, i, 1))),
}));

export function Conciliacion({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const [mes, setMes] = useState(12);
  const q = useQuery({
    queryKey: ['sociedades', 'conciliacion', usuarioId, ejercicio, mes],
    queryFn: () => sociedadesApi.conciliacion(ejercicio, mes),
    retry: false,
  });
  const d = q.data;
  return (
    <div className="space-y-4">
      <label className="block max-w-xs">
        <span className={labelCls}>Hasta el mes</span>
        <select
          className={fieldCls}
          value={mes}
          onChange={(e) => setMes(Number(e.target.value))}
        >
          {MESES.map((m) => (
            <option key={m.mes} value={m.mes}>
              {m.texto}
            </option>
          ))}
        </select>
      </label>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {d && (
        <>
          <Avisos avisos={d.liquidacion.avisos} />
          <Tabla
            nombre="Provisión mensual del impuesto"
            columnas={['Corresponde', 'Contabilizado en la 6300', 'Pendiente']}
          >
            <tr>
              <td className={cifra}>
                {importeFiscal(d.devengo.provisionCentimos)}
              </td>
              <td className={cifra}>
                {importeFiscal(d.devengo.contabilizadoCentimos)}
              </td>
              <td className={cifra}>
                {importeFiscal(d.devengo.pendienteCentimos)}
              </td>
            </tr>
          </Tabla>
          <Liquidacion nombre="Del resultado a la cuota" l={d.liquidacion} />
          <Tabla
            nombre="Ajustes aplicados"
            columnas={['Origen', 'Concepto', 'Clase', 'Importe']}
          >
            {d.liquidacion.ajustes.map((a) => (
              <tr key={a.referencia}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {a.origen === 'cuenta' ? `Cuenta ${a.referencia}` : 'Manual'}
                </th>
                <td className={celda}>{a.concepto}</td>
                <td className={celda}>
                  {a.clase === 'permanente' ? 'Permanente' : 'Temporaria'}
                </td>
                <td className={cifra}>{importeFiscal(a.importeCentimos)}</td>
              </tr>
            ))}
            {!d.liquidacion.ajustes.length && (
              <SinFilas columnas={4} texto="Sin ajustes." />
            )}
          </Tabla>
        </>
      )}
    </div>
  );
}

export function Simulador({ ejercicio }: { ejercicio: number }) {
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const [resultado, setResultado] = useState('');
  const simular = useMutation({
    mutationFn: sociedadesApi.simular,
    onError: (e) => avisar(e, async () => {}),
  });
  if (!can('crear', 'contabilidad'))
    return <p role="status">El simulador es de administración.</p>;
  const previsto = resultado.trim() ? importeOCero(resultado) : undefined;
  const s = simular.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Compara unas decisiones con no tomar ninguna. No guarda nada ni
        sustituye a la asesoría.
      </p>
      <FormularioDecisiones
        nombre="Simular la cuota"
        boton="Simular"
        ocupado={simular.isPending || previsto === null}
        onAplicar={(d) =>
          simular.mutate({
            ...d,
            ejercicio,
            ...(previsto && { resultadoAntesImpuestosCentimos: previsto }),
          })
        }
      >
        <label>
          <span className={labelCls}>
            Resultado previsto (€); vacío, el del mayor
          </span>
          <input
            inputMode="decimal"
            className={fieldCls}
            value={resultado}
            onChange={(e) => setResultado(e.target.value)}
          />
        </label>
      </FormularioDecisiones>
      {s && (
        <>
          <p role="status" className="font-semibold">
            Ahorro en la cuota: {importeFiscal(s.ahorroCuotaCentimos)}
          </p>
          <Avisos avisos={s.simulacion.avisos} />
          <Liquidacion
            nombre="Resultado de la simulación"
            l={s.simulacion}
            comparada={{ texto: 'Sin decisiones', l: s.referencia }}
          />
        </>
      )}
    </div>
  );
}
