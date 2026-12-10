import { expect, type APIRequestContext } from '@playwright/test';
import type { PeriodoContableDto } from '@erp/shared';

export interface MesContable {
  ejercicio: number;
  mes: number;
}

/**
 * Elige el mes contable en el que trabaja una spec de cierre.
 *
 * Esas specs dejan huella permanente en su mes: una periodificación aprobada
 * no se anula, solo cabe una complementaria viva por mes y el cierre CO-PA es
 * inmutable. Playwright repite cada spec en `chromium` y `firefox` (y en los
 * reintentos) contra la misma base, sembrada una vez; con un mes fijo solo la
 * primera pasada encontraba el mes limpio y las demás esperaban botones que ya
 * no aparecían. Aquí se recorre desde `desde` meses atrás (0 = el actual)
 * hacia el pasado y se devuelve el primer mes abierto que `libre` acepte.
 */
export async function buscarMesLibre(
  request: APIRequestContext,
  apiUrl: string,
  headers: Record<string, string>,
  desde: number,
  libre: (m: MesContable) => Promise<boolean>,
): Promise<MesContable> {
  const hoy = new Date();
  const periodos = new Map<number, PeriodoContableDto[]>();
  for (let atras = desde; atras < desde + 12; atras++) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - atras, 1);
    const m = { ejercicio: d.getFullYear(), mes: d.getMonth() + 1 };
    if (!periodos.has(m.ejercicio)) {
      const res = await request.get(
        `${apiUrl}/contabilidad/periodos/${m.ejercicio}`,
        { headers },
      );
      expect(res.status(), await res.text()).toBe(200);
      periodos.set(m.ejercicio, (await res.json()) as PeriodoContableDto[]);
    }
    const periodo = periodos.get(m.ejercicio)!.find((p) => p.mes === m.mes);
    if (periodo?.estado === 'cerrado') continue;
    if (await libre(m)) return m;
  }
  throw new Error(
    `Sin mes contable libre en los 12 meses desde ${desde} atrás: la base de pruebas acumula demasiadas pasadas`,
  );
}
