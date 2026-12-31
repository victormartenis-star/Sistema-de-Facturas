'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  TIPOS_CONFIRMACION,
  avanzarConfirmacionSchema,
  crearConfirmacionSchema,
  hoyMadrid,
  type AvanzarConfirmacionInput,
  type ConfirmacionSaldoDto,
  type CrearConfirmacionInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { SelectorDocumento } from '@/components/selector-documento';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  Modal,
  TableSkeleton,
} from '@/components/ui';
import { auditoriaExternaApi, contactsApi, treasuryApi } from '@/lib/api';
import {
  ESTADOS_CONFIRMACION,
  NOMBRE_CONFIRMACION,
} from '@/lib/cuentas-auditoria';
import { descargar } from '@/lib/descarga';
import { importeFiscal } from '@/lib/fiscal';
import { usePermisos } from '@/lib/permisos';
import { importeOCero } from '@/lib/resultado';
import {
  Campo,
  ModalFormulario,
  useCambio64,
  type Props64,
} from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';

type Accion = AvanzarConfirmacionInput['accion'];
type Abierta = { c: ConfirmacionSaldoDto; accion: Accion | 'carta' };

const ACCIONES: Record<
  ConfirmacionSaldoDto['estado'],
  { accion: Accion; texto: string }[]
> = {
  preparada: [
    { accion: 'enviar', texto: 'Enviada' },
    { accion: 'anular', texto: 'Anular' },
  ],
  enviada: [
    { accion: 'responder', texto: 'Anotar respuesta' },
    { accion: 'sin_respuesta', texto: 'Sin respuesta' },
  ],
  sin_respuesta: [
    { accion: 'enviar', texto: 'Enviada otra vez' },
    { accion: 'responder', texto: 'Anotar respuesta' },
  ],
  con_diferencia: [{ accion: 'conciliar', texto: 'Conciliar' }],
  conforme: [],
  conciliada: [],
  anulada: [],
};

export function Confirmaciones({ ejercicio, usuario }: Props64) {
  const { can } = usePermisos();
  const administra = can('cambiarEstado', 'contabilidad');
  const [creando, setCreando] = useState(false);
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  const q = useQuery({
    queryKey: ['fase64', 'confirmaciones', usuario.id, ejercicio],
    queryFn: () => auditoriaExternaApi.confirmaciones(ejercicio),
    retry: false,
  });
  const cerrar = () => setAbierta(null);
  const avanzar = useCambio64(
    (d: { c: ConfirmacionSaldoDto; paso: AvanzarConfirmacionInput }, clave) =>
      auditoriaExternaApi.avanzarConfirmacion(
        d.c.id,
        d.paso,
        d.c.version,
        clave,
      ),
    () => {
      cerrar();
      return 'Confirmación actualizada';
    },
  );
  const paso = abierta && {
    c: abierta.c,
    ocupado: avanzar.isPending,
    onCerrar: cerrar,
    onEnviar: (d: AvanzarConfirmacionInput) =>
      avanzar.mutate({ c: abierta.c, paso: d }),
  };
  return (
    <>
      <p className="text-sm text-slate-600">
        El ERP prepara la carta y guarda la respuesta. No envía nada: la
        respuesta debe llegar directamente al auditor.
      </p>
      {administra && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Preparar confirmación
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Confirmaciones de ${ejercicio}`}
          columnas={[
            'Destinatario',
            'En libros',
            'Confirmado',
            'Sin explicar',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.confirmaciones.map((c) => (
            <tr key={c.id} data-testid={`confirmacion-${c.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {c.destinatario}
                <span className="block text-xs font-normal text-slate-600">
                  {NOMBRE_CONFIRMACION[c.tipo]}, a {c.corte}
                </span>
              </th>
              <td className={celda}>{importeFiscal(c.librosCentimos)}</td>
              <td className={celda}>{importeFiscal(c.confirmadoCentimos)}</td>
              <td className={celda}>
                {importeFiscal(c.diferencia?.sinExplicarCentimos ?? null)}
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADOS_CONFIRMACION[c.estado]} />
                {c.motivo && (
                  <span className="block text-xs text-slate-600">
                    {c.motivo}
                  </span>
                )}
                {c.partidas.map((p, i) => (
                  <span key={i} className="block text-xs text-slate-600">
                    {p.concepto}: {importeFiscal(p.importeCentimos)}
                  </span>
                ))}
              </td>
              <td className={celda}>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setAbierta({ c, accion: 'carta' })}
                  >
                    Ver carta
                  </button>
                  {administra &&
                    ACCIONES[c.estado].map((a) => (
                      <button
                        key={a.accion}
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setAbierta({ c, accion: a.accion })}
                      >
                        {a.texto}
                      </button>
                    ))}
                </div>
              </td>
            </tr>
          ))}
          {q.data.confirmaciones.length === 0 && (
            <SinFilas columnas={6} texto="No hay confirmaciones preparadas." />
          )}
        </Tabla>
      )}
      {creando && (
        <Crear
          ejercicio={ejercicio}
          usuarioId={usuario.id}
          onCerrar={() => setCreando(false)}
        />
      )}
      {abierta?.accion === 'carta' && (
        <Modal open title="Carta de confirmación" onClose={cerrar}>
          <pre className="mb-3 font-sans text-sm whitespace-pre-wrap">
            {abierta.c.carta}
          </pre>
          <button
            type="button"
            className={btnGhostCls}
            onClick={() =>
              descargar(
                `confirmacion-${ejercicio}-${abierta.c.tipo}.txt`,
                new Blob([abierta.c.carta], {
                  type: 'text/plain;charset=utf-8',
                }),
              )
            }
          >
            Descargar carta
          </button>{' '}
          <button type="button" className={btnGhostCls} onClick={cerrar}>
            Cerrar
          </button>
        </Modal>
      )}
      {paso && abierta.accion === 'enviar' && <Enviar {...paso} />}
      {paso && abierta.accion === 'responder' && (
        <Responder {...paso} usuarioId={usuario.id} />
      )}
      {paso && abierta.accion === 'conciliar' && <Conciliar {...paso} />}
      {paso &&
        (abierta.accion === 'sin_respuesta' || abierta.accion === 'anular') && (
          <DecisionModal
            titulo={
              abierta.accion === 'anular'
                ? 'Anular la confirmación'
                : 'Anotar que no ha respondido'
            }
            descripcion={abierta.c.destinatario}
            pideMotivo
            ocupado={paso.ocupado}
            onConfirmar={(motivo) =>
              paso.onEnviar({
                accion: abierta.accion as 'anular' | 'sin_respuesta',
                motivo: motivo!,
              })
            }
            onCerrar={cerrar}
          />
        )}
    </>
  );
}

function Crear({
  ejercicio,
  usuarioId,
  onCerrar,
}: {
  ejercicio: number;
  usuarioId: string;
  onCerrar: () => void;
}) {
  const [tipo, setTipo] = useState<(typeof TIPOS_CONFIRMACION)[number]>(
    TIPOS_CONFIRMACION[0],
  );
  const [busqueda, setBusqueda] = useState('');
  const [elegido, setElegido] = useState('');
  const banco = tipo === 'banco';
  // El abogado se elige entre los proveedores.
  const clase = tipo === 'cliente' ? 'cliente' : 'proveedor';
  const opciones = useQuery({
    queryKey: ['fase64', 'destinatarios', usuarioId, tipo, busqueda],
    queryFn: async () =>
      banco
        ? (await treasuryApi.listBankAccounts(true)).map((b) => ({
            id: b.id,
            nombre: b.name,
          }))
        : (await contactsApi.list(busqueda, clase)).map((c) => ({
            id: c.id,
            nombre: c.legalName,
          })),
    enabled: banco || busqueda.trim().length >= 3,
    retry: false,
  });
  const r = crearConfirmacionSchema.safeParse({
    ejercicio,
    tipo,
    [banco ? 'cuentaBancariaId' : 'terceroId']: elegido,
  });
  const crear = useCambio64(
    (d: CrearConfirmacionInput, clave) =>
      auditoriaExternaApi.crearConfirmacion(d, clave),
    () => {
      onCerrar();
      return 'Confirmación preparada';
    },
  );
  return (
    <ModalFormulario
      titulo={`Confirmación de saldo de ${ejercicio}`}
      texto="Preparar"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <label className="block">
        <span className={labelCls}>A quién se pide</span>
        <select
          className={fieldCls}
          value={tipo}
          onChange={(e) => {
            setTipo(e.target.value as typeof tipo);
            setElegido('');
          }}
        >
          {TIPOS_CONFIRMACION.map((t) => (
            <option key={t} value={t}>
              {NOMBRE_CONFIRMACION[t]}
            </option>
          ))}
        </select>
      </label>
      {!banco && (
        <Campo
          etiqueta="Buscar por nombre"
          placeholder="Tres letras o más"
          valor={busqueda}
          onCambio={(v) => {
            setBusqueda(v);
            setElegido('');
          }}
        />
      )}
      <AvisoError error={opciones.error} />
      <label className="block">
        <span className={labelCls}>Destinatario</span>
        <select
          className={fieldCls}
          value={elegido}
          onChange={(e) => setElegido(e.target.value)}
        >
          <option value="">Sin elegir</option>
          {opciones.data?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nombre}
            </option>
          ))}
        </select>
      </label>
    </ModalFormulario>
  );
}

interface Paso {
  c: ConfirmacionSaldoDto;
  ocupado: boolean;
  onCerrar: () => void;
  onEnviar: (d: AvanzarConfirmacionInput) => void;
}

function Enviar({ c, ...modal }: Paso) {
  const [fecha, setFecha] = useState('');
  const r = avanzarConfirmacionSchema.safeParse({ accion: 'enviar', fecha });
  return (
    <ModalFormulario
      titulo={`Carta enviada a ${c.destinatario}`}
      texto="Guardar"
      datos={r.data}
      {...modal}
    >
      <Campo
        etiqueta="Fecha de envío"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}

function Responder({ c, usuarioId, ...modal }: Paso & { usuarioId: string }) {
  const [fecha, setFecha] = useState('');
  const [importe, setImporte] = useState('');
  const [documentoId, setDocumento] = useState('');
  const sinSaldo = c.tipo === 'abogado';
  const confirmadoCentimos = sinSaldo ? null : importeOCero(importe);
  const r = avanzarConfirmacionSchema.safeParse({
    accion: 'responder',
    fecha,
    documentoId,
    confirmadoCentimos,
  });
  return (
    <ModalFormulario
      titulo={`Respuesta de ${c.destinatario}`}
      texto="Guardar respuesta"
      // Sin importe se guardaría como si no hubiera confirmado ningún saldo.
      datos={sinSaldo || confirmadoCentimos !== null ? r.data : null}
      {...modal}
    >
      {!sinSaldo && (
        <Campo
          etiqueta="Saldo confirmado (euros)"
          placeholder="1.234,56"
          valor={importe}
          onCambio={setImporte}
        />
      )}
      <SelectorDocumento usuarioId={usuarioId} onCambio={setDocumento} />
      <Campo
        etiqueta="Fecha de la respuesta"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
    </ModalFormulario>
  );
}

function Conciliar({ c, ...modal }: Paso) {
  const vacia = { concepto: '', importe: '' };
  const [partidas, setPartidas] = useState([vacia]);
  const r = avanzarConfirmacionSchema.safeParse({
    accion: 'conciliar',
    partidas: partidas.map((p) => ({
      concepto: p.concepto,
      importeCentimos: importeOCero(p.importe),
    })),
  });
  const cambiar = (i: number, cambio: Partial<typeof vacia>) =>
    setPartidas(partidas.map((p, j) => (j === i ? { ...p, ...cambio } : p)));
  return (
    <ModalFormulario
      titulo={`Conciliar con ${c.destinatario}`}
      texto="Conciliar"
      datos={r.data}
      {...modal}
    >
      <p className="text-sm text-gray-600">
        Diferencia: {importeFiscal(c.diferencia?.diferenciaCentimos ?? null)}.
        Las partidas tienen que explicarla entera, con su signo.
      </p>
      {partidas.map((p, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-2">
          <Campo
            etiqueta={`Partida ${i + 1}`}
            valor={p.concepto}
            onCambio={(concepto) => cambiar(i, { concepto })}
          />
          <Campo
            etiqueta={`Importe ${i + 1} (euros)`}
            valor={p.importe}
            onCambio={(importe) => cambiar(i, { importe })}
          />
        </div>
      ))}
      <button
        type="button"
        className={btnGhostCls}
        onClick={() => setPartidas([...partidas, vacia])}
      >
        Añadir partida
      </button>
    </ModalFormulario>
  );
}
