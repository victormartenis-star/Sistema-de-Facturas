'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  cerrarParteVinculadaSchema,
  crearParteVinculadaSchema,
  marcarCuentaVinculadaSchema,
  type CerrarParteVinculadaInput,
  type CrearParteVinculadaInput,
  type MarcarCuentaVinculadaInput,
  type PartesVinculadasDto,
  type TipoParteVinculada,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { contactsApi, vinculadasApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { NOMBRE_PARTE } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import {
  Selector,
  useCambio60,
  usePartes,
  type Parte,
  type Props60,
} from './comunes';

type Cuenta = PartesVinculadasDto['cuentas'][number];

export function Partes({ usuario }: Props60) {
  const [abierta, setAbierta] = useState<
    | { accion: 'crear' }
    | { accion: 'cerrar' | 'asignar'; parte: Parte }
    | { accion: 'retirar'; cuenta: Cuenta }
    | null
  >(null);
  const cerrar = () => setAbierta(null);
  const q = usePartes(usuario);
  const retirar = useCambio60(
    (d: { c: Cuenta; motivo: string }, clave) =>
      vinculadasApi.retirarCuenta(d.c.id, d.motivo, d.c.version, clave),
    () => {
      cerrar();
      return 'Cuenta retirada';
    },
  );
  const { can } = usePermisos();
  const escribe = can('editar', 'contabilidad');
  return (
    <>
      {escribe && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setAbierta({ accion: 'crear' })}
        >
          Añadir parte vinculada
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <Tabla
            nombre="Partes vinculadas"
            columnas={['Persona', 'Vinculación', 'Vigencia', 'Acciones']}
          >
            {q.partes.map((p) => (
              <tr key={p.id} data-testid="parte-vinculada">
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {p.nombre}
                  {p.nif && (
                    <span className="block text-xs font-normal text-slate-600">
                      {p.nif}
                    </span>
                  )}
                </th>
                <td className={celda}>
                  {NOMBRE_PARTE[p.tipo]}
                  <span className="block text-xs text-slate-600">
                    {p.motivo}
                  </span>
                </td>
                <td className={celda}>
                  Desde el {p.desde}
                  {p.hasta && (
                    <span className="block text-xs text-slate-600">
                      Hasta el {p.hasta}: {p.motivoFin}
                    </span>
                  )}
                </td>
                <td className={celda}>
                  {escribe && !p.hasta && (
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          setAbierta({ accion: 'asignar', parte: p })
                        }
                      >
                        Asignar cuenta
                      </button>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          setAbierta({ accion: 'cerrar', parte: p })
                        }
                      >
                        Dar de baja
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {q.partes.length === 0 && (
              <SinFilas columnas={4} texto="No hay partes vinculadas." />
            )}
          </Tabla>
          <Tabla
            nombre="Cuentas asignadas"
            columnas={['Cuenta', 'Parte vinculada', 'Acciones']}
          >
            {q.cuentas.map((c) => (
              <tr key={c.id} data-testid={`cuenta-${c.cuenta}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {c.cuenta} {c.nombre}
                </th>
                <td className={celda}>{q.nombre(c.parteId)}</td>
                <td className={celda}>
                  {escribe && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() =>
                        setAbierta({ accion: 'retirar', cuenta: c })
                      }
                    >
                      Retirar
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {q.cuentas.length === 0 && (
              <SinFilas columnas={3} texto="No hay cuentas asignadas." />
            )}
          </Tabla>
        </>
      )}
      {abierta?.accion === 'crear' && (
        <Crear usuarioId={usuario.id} onCerrar={cerrar} />
      )}
      {abierta?.accion === 'cerrar' && (
        <Baja parte={abierta.parte} onCerrar={cerrar} />
      )}
      {abierta?.accion === 'asignar' && (
        <Asignar parte={abierta.parte} onCerrar={cerrar} />
      )}
      {abierta?.accion === 'retirar' && (
        <DecisionModal
          titulo={`Retirar la cuenta ${abierta.cuenta.cuenta}`}
          descripcion="Sus asientos dejarán de contar como operaciones vinculadas."
          pideMotivo
          ocupado={retirar.isPending}
          onConfirmar={(motivo) =>
            retirar.mutate({ c: abierta.cuenta, motivo: motivo! })
          }
          onCerrar={cerrar}
        />
      )}
    </>
  );
}

function Crear({
  usuarioId,
  onCerrar,
}: {
  usuarioId: string;
  onCerrar: () => void;
}) {
  const [busqueda, setBusqueda] = useState('');
  const [contactoId, setContactoId] = useState('');
  const [tipo, setTipo] = useState<TipoParteVinculada>('socio_unico');
  const [motivo, setMotivo] = useState('');
  const [desde, setDesde] = useState('');
  const terceros = useQuery({
    queryKey: ['fase60', 'terceros', usuarioId, busqueda],
    queryFn: () => contactsApi.list(busqueda, ''),
    enabled: busqueda.trim().length >= 3,
    retry: false,
  });
  const r = crearParteVinculadaSchema.safeParse({
    contactoId,
    tipo,
    motivo,
    desde,
  });
  const crear = useCambio60(
    (d: CrearParteVinculadaInput, clave) => vinculadasApi.crearParte(d, clave),
    () => {
      onCerrar();
      return 'Parte vinculada añadida';
    },
  );
  return (
    <ModalFormulario
      titulo="Añadir parte vinculada"
      texto="Añadir"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <Campo
        etiqueta="Buscar por nombre"
        placeholder="Tres letras o más"
        valor={busqueda}
        onCambio={(v) => {
          // Lo elegido podría no estar en la lista nueva.
          setBusqueda(v);
          setContactoId('');
        }}
      />
      <AvisoError error={terceros.error} />
      <Selector
        etiqueta="Tercero"
        valor={contactoId}
        onCambio={setContactoId}
        vacio="Sin elegir"
        opciones={Object.fromEntries(
          (terceros.data ?? []).map((c) => [c.id, c.legalName]),
        )}
      />
      <Selector
        etiqueta="Vinculación"
        valor={tipo}
        onCambio={setTipo}
        opciones={NOMBRE_PARTE}
      />
      <Campo
        etiqueta="Por qué está vinculada"
        valor={motivo}
        onCambio={setMotivo}
      />
      <Campo
        etiqueta="Desde qué día"
        type="date"
        valor={desde}
        onCambio={setDesde}
      />
    </ModalFormulario>
  );
}

function Baja({ parte, onCerrar }: { parte: Parte; onCerrar: () => void }) {
  const [hasta, setHasta] = useState('');
  const [motivo, setMotivo] = useState('');
  const r = cerrarParteVinculadaSchema.safeParse({ hasta, motivo });
  const baja = useCambio60(
    (d: CerrarParteVinculadaInput, clave) =>
      vinculadasApi.cerrarParte(parte.id, d, parte.version, clave),
    () => {
      onCerrar();
      return 'Parte vinculada dada de baja';
    },
  );
  return (
    <ModalFormulario
      titulo={`Dar de baja a ${parte.nombre}`}
      texto="Dar de baja"
      datos={r.data}
      ocupado={baja.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => baja.mutate(d)}
    >
      <p className="text-sm text-slate-600">
        No se puede deshacer. Sus operaciones hasta ese día siguen contando.
      </p>
      <Campo
        etiqueta="Último día de la vinculación"
        type="date"
        valor={hasta}
        onCambio={setHasta}
      />
      <Campo etiqueta="Motivo" valor={motivo} onCambio={setMotivo} />
    </ModalFormulario>
  );
}

function Asignar({ parte, onCerrar }: { parte: Parte; onCerrar: () => void }) {
  const [cuenta, setCuenta] = useState('');
  const r = marcarCuentaVinculadaSchema.safeParse({
    parteId: parte.id,
    cuenta: cuenta.trim(),
  });
  const asignar = useCambio60(
    (d: MarcarCuentaVinculadaInput, clave) =>
      vinculadasApi.marcarCuenta(d, clave),
    () => {
      onCerrar();
      return 'Cuenta asignada';
    },
  );
  return (
    <ModalFormulario
      titulo={`Asignar una cuenta a ${parte.nombre}`}
      texto="Asignar"
      datos={r.data}
      ocupado={asignar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => asignar.mutate(d)}
    >
      <Campo etiqueta="Código de cuenta" valor={cuenta} onCambio={setCuenta} />
      <p className="text-sm text-slate-600">
        Solo cuentas de deudas, créditos y cuentas corrientes: 160 a 163, 242,
        252, 510 a 513, 532, 542, 551 y 552.
      </p>
    </ModalFormulario>
  );
}
