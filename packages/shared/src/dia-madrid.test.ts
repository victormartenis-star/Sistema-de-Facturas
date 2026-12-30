import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hoyMadrid } from './calculo';

/**
 * Arquitectura: «hoy» y el día de un instante son los de Madrid (`hoyMadrid`).
 * Entre las 00:00 y las 01:00/02:00 el día UTC aún es el anterior.
 *
 * La aritmética sobre medianoche UTC (`Date.UTC(...)`, `...T00:00:00Z`) y las
 * validaciones de formato no dependen del reloj: se reconocen solas y no van
 * en la lista.
 */
const EXCEPCIONES: Record<string, string> = {
  'apps/api/src/audit/audit-anchor.service.ts':
    'las anclas diarias cierran el día UTC, como las particiones',
  'apps/api/src/audit/audit-integrity.service.ts':
    'verifica las anclas, que son por día UTC',
  'apps/api/src/aplicacion-cobros/aplicacion-cobros.service.ts':
    'la reversión de cobros va al día UTC de `reversed_at`',
  'apps/api/src/contabilidad/contabilidad.service.ts':
    'el contra-asiento usa el día UTC de la reversión, como la conciliación',
  'apps/api/src/contabilidad/conciliacion-cierre.service.ts':
    'la reversión de cobros se corta por día UTC a propósito',
  'apps/api/src/co-pa/margen-co-pa.service.ts':
    'mismo criterio de reversión de cobros que la conciliación',
};

const RAIZ = resolve(__dirname, '..', '..', '..');
const CARPETAS = [
  'apps/api/src',
  'apps/mcp/src',
  'apps/web/src',
  'packages/db/src',
  'packages/shared/src',
];

/** Lo que construye una fecha sin leer el reloj ni partir de un instante. */
const MEDIANOCHE_UTC = /Date\.UTC\(|T00:00:00(\.000)?Z|MS_DIA/;

/** Texto del receptor de `.toISOString()`: identificador o expresión. */
function receptor(src: string, fin: number): string {
  let i = fin;
  while (/\s/.test(src[i - 1] ?? '')) i--;
  const tope = i;
  let nivel = 0;
  while (i > 0) {
    const c = src[i - 1];
    if (c === ')') nivel++;
    else if (c === '(') {
      if (nivel === 0) break;
      nivel--;
    } else if (nivel === 0 && !/[\w$.?!]/.test(c)) {
      if (!/\bnew\s$/.test(src.slice(Math.max(0, i - 5), i))) break;
    }
    i--;
  }
  return src.slice(i, tope);
}

/** Usos del día UTC en un fichero, uno por línea. */
function usosDiaUtc(fuente: string): string[] {
  // Descarte rápido: la mayoría de ficheros no tiene ningún candidato.
  if (!/toISOString|slice\(0, |time zone|todayIso|current_date/i.test(fuente))
    return [];
  const src = fuente
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|\s)\/\/.*$/gm, '$1');
  const usos: string[] = [];
  const anotar = (pos: number, que: string) =>
    usos.push(`${src.slice(0, pos).split('\n').length}: ${que}`);

  const corte =
    /\.toISOString\(\)\s*\.(slice|substring|substr|split)\(\s*(0|'T'|"T")/g;
  for (const m of src.matchAll(corte)) {
    const r = receptor(src, m.index);
    if (MEDIANOCHE_UTC.test(r)) continue;
    // Variable local: vale si su declaración más cercana es medianoche UTC.
    const nombre = /^(?:new Date\()?(\w+)\)?$/.exec(r)?.[1];
    if (nombre) {
      const previas = [
        ...src
          .slice(0, m.index)
          .matchAll(
            new RegExp(`\\b(?:const|let) ${nombre} = ([\\s\\S]*?);`, 'g'),
          ),
      ];
      if (MEDIANOCHE_UTC.test(previas.at(-1)?.[1] ?? '')) continue;
    }
    anotar(m.index, `${r}.toISOString()`);
  }
  // Instantes que la API devuelve como texto ISO: `creadoEn.slice(0, 10)`.
  for (const m of src.matchAll(/(At|En)[?!]?\.slice\(0, (7|10)\)/g))
    anotar(m.index, m[0]);
  for (const m of src.matchAll(/at time zone 'UTC'\)?::date/gi))
    anotar(m.index, m[0]);
  for (const m of src.matchAll(/\btodayIso\b|\bcurrent_date\b/gi))
    anotar(m.index, m[0]);
  return usos;
}

function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return ficheros(p);
    return /(?<!\.test|\.spec|\.d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('día de Madrid', () => {
  it('a las 00:30 de Madrid ya es el día nuevo, en invierno y en verano', () => {
    expect(hoyMadrid(new Date('2031-01-14T23:30:00Z'))).toBe('2031-01-15');
    expect(hoyMadrid(new Date('2031-07-14T22:30:00Z'))).toBe('2031-07-15');
  });

  it('reconoce los usos del día UTC', () => {
    for (const malo of [
      'const hoy = new Date().toISOString().slice(0, 10);',
      "const hoy = new Date().toISOString().split('T')[0];",
      'const f = new Date(Date.now() + 5).toISOString()\n  .slice(0, 10);',
      'const f = (x.reviewedAt ?? x.createdAt).toISOString().slice(0, 7);',
      'const d = new Date(); d.setUTCDate(1); d.toISOString().slice(0, 7);',
      '<p>{c.cerradoEn?.slice(0, 10)}</p>',
      "sql`(reversed_at at time zone 'UTC')::date`",
    ])
      expect(usosDiaUtc(malo), malo).toHaveLength(1);
  });

  it('admite la aritmética sobre medianoche UTC y los instantes completos', () => {
    for (const bueno of [
      'new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)',
      'const d = new Date(`${iso}T00:00:00Z`); d.toISOString().slice(0, 10);',
      'const dto = { createdAt: r.createdAt.toISOString() };',
      '// antes: new Date().toISOString().slice(0, 10)',
    ])
      expect(usosDiaUtc(bueno), bueno).toEqual([]);
  });

  it('nadie usa el día UTC fuera de las excepciones, y todas siguen vigentes', () => {
    const conUso = new Map<string, string[]>();
    for (const c of CARPETAS)
      for (const f of ficheros(join(RAIZ, c))) {
        const usos = usosDiaUtc(readFileSync(f, 'utf8'));
        if (usos.length)
          conUso.set(relative(RAIZ, f).split(sep).join('/'), usos);
      }
    const infractores = [...conUso].filter(([f]) => !(f in EXCEPCIONES));
    expect(infractores).toEqual([]);
    expect(Object.keys(EXCEPCIONES).filter((f) => !conUso.has(f))).toEqual([]);
  }, 30_000);
});
