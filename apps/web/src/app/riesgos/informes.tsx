'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hoyMadrid } from '@erp/shared';
import { riesgosApi as api } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { TIPO_DEPENDENCIA, puntuacion } from '@/lib/riesgos';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { Boton, clave72, dirige, type Props72 } from './comunes';

export function Informes({ usuario, operar }: Props72) {
  const [elegido, elegir] = useState<string | null>(null);
  const informes = useQuery({
    queryKey: clave72(usuario, 'informes'),
    queryFn: () => api.informes(),
    retry: false,
  });
  const informe = useQuery({
    queryKey: clave72(usuario, 'informe', elegido),
    queryFn: () => api.informe(elegido!),
    enabled: !!elegido,
    retry: false,
  });
  const lista = informes.data?.informes;
  const i = elegido ? informe.data : undefined;
  const r = i?.datos.resumen;
  return (
    <Seccion
      titulo="Informe trimestral"
      acciones={
        dirige(usuario) && (
          <Boton
            principal
            onClick={() => {
              const hoy = hoyMadrid();
              operar({
                accion: 'informe',
                ruta: '/riesgos/informes',
                inicial: {
                  ejercicio: hoy.slice(0, 4),
                  trimestre: String(Math.ceil(Number(hoy.slice(5, 7)) / 3)),
                },
              });
            }}
          >
            Emitir informe
          </Boton>
        )
      }
    >
      <AvisoError error={informes.error} />
      {lista?.length === 0 && <p>Sin informes emitidos.</p>}
      <Tabla
        etiqueta="Informes de riesgos"
        columnas={['Trimestre', 'Edición', 'Emitido', 'Acciones']}
      >
        {lista?.map((x) => (
          <tr key={x.id} className="border-t">
            <td className="p-2">
              T{x.trimestre} {x.ejercicio}
            </td>
            <td>{x.edicion}</td>
            <td>{x.emitidoEl}</td>
            <td>
              <Boton onClick={() => elegir((y) => (y === x.id ? null : x.id))}>
                {elegido === x.id ? 'Ocultar informe' : 'Ver informe'}
              </Boton>
            </td>
          </tr>
        ))}
      </Tabla>
      <AvisoError error={elegido ? informe.error : null} />
      {i && r && (
        <section
          aria-label={`Informe T${i.trimestre} ${i.ejercicio}`}
          className="space-y-3 border p-4"
        >
          <p role="status">
            {i.integro
              ? '🟢 Sin cambios desde que se emitió.'
              : '🔴 El contenido no coincide con su huella.'}
          </p>
          <p>
            Situación a {i.datos.situacionA}; hechos del {i.datos.periodo.desde}{' '}
            al {i.datos.periodo.hasta}.
          </p>
          <p>
            {r.abiertos} riesgos abiertos: {r.porNivel.critico} críticos,{' '}
            {r.porNivel.alto} altos, {r.porNivel.medio} medios,{' '}
            {r.porNivel.bajo} bajos y {r.sinEvaluar} sin evaluar.{' '}
            {r.accionesVencidas} acciones fuera de plazo. Impacto del trimestre:{' '}
            {importe68(r.impactoMaterializadoCentimos)}.
          </p>
          {i.comentarios && <p>{i.comentarios}</p>}
          <Tabla
            etiqueta="Riesgos del informe"
            columnas={['Código', 'Riesgo', 'Dueño', 'Residual', 'Estado']}
          >
            {i.datos.riesgos.map((x) => (
              <tr key={x.id} className="border-t">
                <td className="p-2">{x.codigo}</td>
                <td>{x.titulo}</td>
                <td>{x.responsable}</td>
                <td>{puntuacion(x.residual, x.nivel)}</td>
                <td>
                  {x.estado === 'cerrado'
                    ? `Cerrado el ${x.fechaCierre ?? ''}`
                    : 'Abierto'}
                </td>
              </tr>
            ))}
          </Tabla>
          <ul className="text-sm">
            {i.datos.alertas.map((a) => (
              <li key={`${a.codigo}:${a.entidadId}`}>{a.mensaje}</li>
            ))}
          </ul>
          <Tabla
            etiqueta="Hechos del trimestre"
            columnas={['Riesgo', 'Fecha', 'Impacto', 'Qué pasó']}
          >
            {i.datos.materializaciones.map((m, n) => (
              <tr key={n} className="border-t">
                <td className="p-2">{m.riesgo}</td>
                <td>{m.fecha}</td>
                <td>{importe68(m.impactoCentimos)}</td>
                <td>{m.descripcion}</td>
              </tr>
            ))}
          </Tabla>
          <Tabla
            etiqueta="Pólizas del informe"
            columnas={['Póliza', 'Aseguradora', 'Vigencia', 'Siniestros']}
          >
            {i.datos.polizas.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="p-2">
                  {p.numero} · {p.descripcion}
                </td>
                <td>{p.aseguradora}</td>
                <td>
                  {p.desde} a {p.hasta}
                </td>
                <td>{p.siniestros.length}</td>
              </tr>
            ))}
          </Tabla>
          <Tabla
            etiqueta="Dependencias del informe"
            columnas={['Dependencia', 'Tipo', 'Criticidad', 'Plan']}
          >
            {i.datos.dependencias.map((x) => (
              <tr key={x.id} className="border-t">
                <td className="p-2">{x.nombre}</td>
                <td>{TIPO_DEPENDENCIA[x.tipo]}</td>
                <td>{x.criticidad} de 5</td>
                <td>{x.plan}</td>
              </tr>
            ))}
          </Tabla>
        </section>
      )}
    </Seccion>
  );
}
