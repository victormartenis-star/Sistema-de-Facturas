import type { ReactNode } from 'react';

export const ESTADO_LIMITE = {
  sin_limite: 'Sin límite',
  dentro: 'Dentro del límite',
  superado: 'Límite superado',
} as const;

export const Tabla = ({
  etiqueta,
  columnas,
  children,
}: {
  etiqueta: string;
  columnas: string[];
  children: ReactNode;
}) => (
  <div className="overflow-x-auto">
    <table aria-label={etiqueta} className="w-full text-left text-sm">
      <thead>
        <tr>
          {columnas.map((t) => (
            <th key={t} className="p-2">
              {t}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
