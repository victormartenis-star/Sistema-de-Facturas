'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAvisarError } from '@/components/toast';
import { fieldCls, labelCls } from '@/components/ui';
import { documentsApi } from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { textoDeError } from '@/lib/errores';

type Doc = { id: string; fileName: string };

/** Elige un documento del ERP: se sube uno nuevo o se busca uno ya subido. */
export function SelectorDocumento({
  usuarioId,
  onCambio,
}: {
  usuarioId: string;
  /** Vacío mientras no hay nada elegido, también durante una subida. */
  onCambio: (id: string) => void;
}) {
  const avisar = useAvisarError();
  const [busqueda, setBusqueda] = useState('');
  const [elegido, setElegido] = useState<Doc | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const docs = useQuery({
    queryKey: ['selector-documento', usuarioId, busqueda],
    queryFn: () => documentsApi.list(busqueda, '', ''),
    enabled: busqueda.trim().length >= 3,
    retry: false,
  });
  // Lo elegido sigue a la vista aunque se busque otra cosa.
  const lista: Doc[] = [
    ...(elegido ? [elegido] : []),
    ...(docs.data ?? []).filter((d) => d.id !== elegido?.id),
  ];
  const elegir = (d: Doc | null) => {
    setElegido(d);
    onCambio(d?.id ?? '');
  };
  const subir = async (file: File) => {
    elegir(null);
    setSubiendo(true);
    try {
      elegir(await documentsApi.upload(file, { docType: 'otro' }));
    } catch (e) {
      avisar(e);
    } finally {
      setSubiendo(false);
    }
  };
  return (
    <>
      <label className="block">
        <span className={labelCls}>Subir documento (PDF o imagen)</span>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          disabled={subiendo}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void subir(f);
          }}
        />
      </label>
      <label className="block">
        <span className={labelCls}>O buscar uno ya subido</span>
        <input
          className={fieldCls}
          placeholder="Tres letras o más"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
      </label>
      {docs.error && (
        <p role="alert" className="text-sm text-red-800">
          {textoDeError(docs.error)} {refSoporte(docs.error)}
        </p>
      )}
      <label className="block">
        <span className={labelCls}>Documento</span>
        <select
          className={fieldCls}
          disabled={subiendo}
          value={elegido?.id ?? ''}
          onChange={(e) =>
            elegir(lista.find((d) => d.id === e.target.value) ?? null)
          }
        >
          <option value="">{subiendo ? 'Subiendo…' : 'Sin elegir'}</option>
          {lista.map((d) => (
            <option key={d.id} value={d.id}>
              {d.fileName}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
