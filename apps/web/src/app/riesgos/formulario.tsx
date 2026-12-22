'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { tieneRol, todayIso, type UserDto } from '@erp/shared';
import { ApiError, projectsApi, riesgosApi as api } from '@/lib/api';
import {
  cuerpoDe,
  partes,
  type CampoFormulario,
  type Valores,
} from '@/lib/riesgos';
import { fieldCls, labelCls, selectCls } from '@/components/ui';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { useCambio } from '../umbrales/comunes';
import { clave72 } from './comunes';
import { formularioDe, type Operacion } from '@/lib/riesgos-formularios';

export function FormularioRiesgos({
  o,
  usuario,
  onCerrar,
}: {
  o: Operacion;
  usuario: UserDto;
  onCerrar: () => void;
}) {
  const f = formularioDe(o.accion);
  const [v, setV] = useState<Valores>(() => ({
    // Una lista enseña su primera opción: tiene que ser también su valor.
    ...Object.fromEntries(
      f.campos
        .filter((x) => x.tipo === 'lista')
        .map((x) => [x.n, x.opciones![0]![0]]),
    ),
    ...(f.campos.some((x) => x.n === 'fecha') && { fecha: todayIso() }),
    ...o.inicial,
  }));
  const pide = (tipo: CampoFormulario['tipo']) =>
    f.campos.some((x) => x.tipo === tipo);
  const personas = useQuery({
    queryKey: clave72(usuario, 'responsables'),
    queryFn: () => api.responsables(),
    enabled: pide('persona'),
    retry: false,
  });
  const obras = useQuery({
    queryKey: clave72(usuario, 'obras'),
    queryFn: () => projectsApi.list('', ''),
    enabled: pide('obra'),
    retry: false,
  });
  const permitido = tieneRol(usuario.role, f.roles);
  const guardar = useCambio(
    (d: object, clave: string): Promise<unknown> => {
      if (!permitido) throw new Error('No tienes permiso para esta acción');
      return api.escribir(f.dto, o.ruta, d, clave, {
        metodo: f.metodo,
        ...(o.version !== undefined && { version: o.version }),
      });
    },
    () => 'Operación registrada',
    'fase72',
    `${usuario.id}:${f.metodo ?? 'POST'}:${o.ruta}:${o.version ?? ''}`,
  );
  const poner = (n: string, x: string) => setV((a) => ({ ...a, [n]: x }));
  const validacion = f.esquema.safeParse({
    ...cuerpoDe(f.campos, v),
    ...o.fijo,
  });
  const opciones = (
    x: CampoFormulario,
  ): readonly (readonly [string, string])[] =>
    x.tipo === 'persona'
      ? [
          ['', 'Elige una persona'],
          ...(personas.data?.responsables ?? []).map(
            (p) => [p.id, p.nombre] as const,
          ),
        ]
      : x.tipo === 'obra'
        ? [
            ['', 'Sin obra'],
            ...(obras.data ?? []).map(
              (p) => [p.id, `${p.code} · ${p.name}`] as const,
            ),
          ]
        : (x.opciones ?? []);

  return (
    <ModalFormulario
      titulo={f.titulo}
      texto="Confirmar"
      datos={
        permitido && validacion.success ? (validacion.data as object) : null
      }
      ocupado={guardar.isPending}
      // Cerrar a medio envío perdería la clave y permitiría duplicarlo.
      onCerrar={() => {
        if (!guardar.isPending) onCerrar();
      }}
      onEnviar={(d) =>
        guardar.mutate(d, {
          onSuccess: onCerrar,
          // La versión leída ya no sirve: hay que abrirlo de nuevo.
          onError: (e) => {
            if (e instanceof ApiError && e.code === 'VERSION_CONFLICT')
              onCerrar();
          },
        })
      }
    >
      {o.sobre && <p className="font-medium">{o.sobre}</p>}
      <AvisoError error={personas.error ?? obras.error} />
      {f.campos
        .filter((x) => !x.si || x.si(v))
        .map((x) => {
          const valor = v[x.n] ?? '';
          if (x.tipo === 'marcas')
            return (
              <fieldset key={x.n}>
                <legend className={labelCls}>{x.etiqueta}</legend>
                {x.opciones!.map(([id, texto]) => (
                  <label key={id} className="mr-4 inline-flex gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={partes(valor).includes(id)}
                      onChange={(e) =>
                        poner(
                          x.n,
                          (e.target.checked
                            ? [...partes(valor), id]
                            : partes(valor).filter((p) => p !== id)
                          ).join(','),
                        )
                      }
                    />
                    {texto}
                  </label>
                ))}
              </fieldset>
            );
          if (x.tipo === 'lista' || x.tipo === 'persona' || x.tipo === 'obra')
            return (
              <label key={x.n} className="block">
                <span className={labelCls}>{x.etiqueta}</span>
                <select
                  className={selectCls}
                  value={valor}
                  onChange={(e) => poner(x.n, e.target.value)}
                >
                  {opciones(x).map(([id, texto]) => (
                    <option key={id} value={id}>
                      {texto}
                    </option>
                  ))}
                </select>
              </label>
            );
          if (x.tipo === 'largo')
            return (
              <label key={x.n} className="block">
                <span className={labelCls}>{x.etiqueta}</span>
                <textarea
                  className={fieldCls}
                  rows={3}
                  value={valor}
                  onChange={(e) => poner(x.n, e.target.value)}
                />
              </label>
            );
          return (
            <Campo
              key={x.n}
              etiqueta={x.etiqueta}
              type={x.tipo === 'fecha' ? 'date' : 'text'}
              valor={valor}
              onCambio={(t) => poner(x.n, t)}
            />
          );
        })}
      {f.aviso && <p className="text-sm">{f.aviso}</p>}
      {!permitido && <p>No tienes permiso para esta acción.</p>}
    </ModalFormulario>
  );
}
