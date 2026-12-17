'use client';

import { useState } from 'react';
import { Modal, btnGhostCls, btnPrimaryCls, fieldCls, labelCls } from './ui';

/** Confirma una decisión. Pide motivo (10 caracteres o más) si es obligatorio. */
export function DecisionModal({
  titulo,
  descripcion,
  pideMotivo,
  topeMotivo = 500,
  ocupado,
  onConfirmar,
  onCerrar,
}: {
  titulo: string;
  descripcion: string;
  pideMotivo: boolean;
  topeMotivo?: number;
  ocupado: boolean;
  onConfirmar: (motivo?: string) => void;
  onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const valido = !pideMotivo || motivo.trim().length >= 10;
  return (
    <Modal open title={titulo} onClose={onCerrar}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valido && !ocupado)
            onConfirmar(pideMotivo ? motivo.trim() : undefined);
        }}
      >
        <p className="text-sm text-gray-600">{descripcion}</p>
        {pideMotivo && (
          <label className="block">
            <span className={labelCls}>Motivo (mínimo 10 caracteres)</span>
            <textarea
              className={fieldCls}
              rows={3}
              maxLength={topeMotivo}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhostCls} onClick={onCerrar}>
            Cancelar
          </button>
          <button
            type="submit"
            className={`${btnPrimaryCls} disabled:opacity-50`}
            disabled={!valido || ocupado}
          >
            Confirmar
          </button>
        </div>
      </form>
    </Modal>
  );
}
