'use client';

import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type PointerEvent } from 'react';
import {
  SIGNATURE_ESTADO_LABELS,
  SIGNER_ESTADO_LABELS,
  signatureRequestCreateSchema,
  type CuentaAnualDto,
  type SignatureRequestDto,
  type SignatureSignerDto,
  type UserDto,
} from '@erp/shared';
import { btnGhostCls, fieldCls, labelCls } from '@/components/ui';
import { cuentasAnualesApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { AvisoError } from '../fiscal/comunes';
import { ModalFormulario, useCambio64 } from './comunes';

/** Solicitudes de firma de una edición concreta, la más reciente primero. */
export const useFirmas = (cuentasId: string, usuarioId: string) =>
  useQuery({
    queryKey: ['fase64', 'firmas', usuarioId, cuentasId],
    queryFn: async () =>
      (await cuentasAnualesApi.firmas()).filter(
        (f) => f.entityId === cuentasId,
      ),
    retry: false,
  });

export function Firmas({
  cuentas,
  usuario,
}: {
  cuentas: CuentaAnualDto;
  usuario: UserDto;
}) {
  const q = useFirmas(cuentas.id, usuario.id);
  const [pidiendo, setPidiendo] = useState(false);
  const [firmante, setFirmante] = useState<{
    solicitud: SignatureRequestDto;
    f: SignatureSignerDto;
  } | null>(null);
  const { can } = usePermisos();
  const gestiona =
    can('cambiarEstado', 'contabilidad') && cuentas.estado === 'formulada';
  const abierta = q.data?.some(
    (f) => f.estado === 'pendiente' || f.estado === 'completada',
  );
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
      <h3 className="font-medium">Firma de los administradores</h3>
      <AvisoError error={q.error} />
      {q.data?.map((s) => (
        <div key={s.id} data-testid="solicitud-firma">
          <p className="text-xs text-slate-600">
            {SIGNATURE_ESTADO_LABELS[s.estado]}
          </p>
          <ul>
            {s.firmantes.map((f) => (
              <li key={f.id} className="flex items-center gap-2">
                {f.nombre}: {SIGNER_ESTADO_LABELS[f.estado]}
                {gestiona &&
                  s.estado === 'pendiente' &&
                  f.estado === 'pendiente' && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setFirmante({ solicitud: s, f })}
                    >
                      Firmar
                    </button>
                  )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {q.data?.length === 0 && (
        <p className="text-slate-600">Todavía no se ha pedido la firma.</p>
      )}
      {gestiona && q.data && !abierta && (
        <button
          type="button"
          className={btnGhostCls}
          onClick={() => setPidiendo(true)}
        >
          Pedir la firma
        </button>
      )}
      {pidiendo && (
        <Pedir cuentas={cuentas} onCerrar={() => setPidiendo(false)} />
      )}
      {firmante && <Firmar {...firmante} onCerrar={() => setFirmante(null)} />}
    </div>
  );
}

function Pedir({
  cuentas,
  onCerrar,
}: {
  cuentas: CuentaAnualDto;
  onCerrar: () => void;
}) {
  const [nombres, setNombres] = useState('');
  const r = signatureRequestCreateSchema.safeParse({
    entityTipo: 'cuentas_anuales',
    entityId: cuentas.id,
    titulo: `Cuentas anuales de ${cuentas.ejercicio}, edición ${cuentas.edicion}`,
    firmantes: nombres
      .split('\n')
      .filter((n) => n.trim())
      .map((nombre) => ({ nombre })),
  });
  const pedir = useCambio64(cuentasAnualesApi.pedirFirma, () => {
    onCerrar();
    return 'Firma pedida';
  });
  return (
    <ModalFormulario
      titulo="Pedir la firma"
      texto="Pedir firma"
      datos={r.data}
      ocupado={pedir.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => pedir.mutate(d)}
    >
      <label className="block">
        <span className={labelCls}>Administradores, uno por línea</span>
        <textarea
          className={fieldCls}
          rows={3}
          value={nombres}
          onChange={(e) => setNombres(e.target.value)}
        />
      </label>
    </ModalFormulario>
  );
}

function Firmar({
  solicitud,
  f,
  onCerrar,
}: {
  solicitud: SignatureRequestDto;
  f: SignatureSignerDto;
  onCerrar: () => void;
}) {
  const [trazo, setTrazo] = useState('');
  const firmar = useCambio64(
    (d: string) => cuentasAnualesApi.firmar(solicitud.id, f.id, d),
    () => {
      onCerrar();
      return 'Firma registrada';
    },
  );
  return (
    <ModalFormulario
      titulo={`Firma de ${f.nombre}`}
      texto="Registrar firma"
      datos={trazo}
      ocupado={firmar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => firmar.mutate(d)}
    >
      <p className="text-sm text-gray-600">
        Firma dentro del recuadro. Del trazo solo se guarda su huella.
      </p>
      <Lienzo onTrazo={setTrazo} />
    </ModalFormulario>
  );
}

/** Recuadro para firmar con ratón, lápiz o dedo; devuelve el PNG en base64. */
function Lienzo({ onTrazo }: { onTrazo: (base64: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dibujando = useRef(false);
  const punto = (e: PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    return [
      ((e.clientX - r.left) * c.width) / r.width,
      ((e.clientY - r.top) * c.height) / r.height,
    ] as const;
  };
  const terminar = () => {
    if (!dibujando.current) return;
    dibujando.current = false;
    onTrazo(ref.current!.toDataURL('image/png').split(',')[1]);
  };
  return (
    <>
      <canvas
        ref={ref}
        width={440}
        height={160}
        role="img"
        aria-label="Recuadro de firma"
        className="w-full touch-none rounded-lg border border-slate-300 bg-white"
        onPointerDown={(e) => {
          const g = e.currentTarget.getContext('2d')!;
          e.currentTarget.setPointerCapture(e.pointerId);
          dibujando.current = true;
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(...punto(e));
        }}
        onPointerMove={(e) => {
          if (!dibujando.current) return;
          const g = e.currentTarget.getContext('2d')!;
          g.lineTo(...punto(e));
          g.stroke();
        }}
        onPointerUp={terminar}
        onPointerCancel={terminar}
      />
      <button
        type="button"
        className={btnGhostCls}
        onClick={() => {
          const c = ref.current!;
          c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
          onTrazo('');
        }}
      >
        Borrar
      </button>
    </>
  );
}
