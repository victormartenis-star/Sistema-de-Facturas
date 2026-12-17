import { describe, expect, it } from 'vitest';
import {
  NIVEL_ROL_APROBADOR,
  ROLES_ADMINISTRACION,
  ROLES_APP,
  ROLES_APROBADOR,
  ROLES_DIRECCION,
  ROLES_DIRECCION_Y_OBRA,
  ROLES_EXTERNOS,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_LECTURA_AUDITORIA,
  ROLES_OBRA,
  ROLES_RESTRINGIDOS_POR_OBRA,
  ROLES_SOLO_ADMIN,
  USER_ROLES,
  tieneRol,
  type UserRole,
} from './roles';

const GRUPOS: Record<string, readonly UserRole[]> = {
  ROLES_SOLO_ADMIN,
  ROLES_DIRECCION,
  ROLES_ADMINISTRACION,
  ROLES_OBRA,
  ROLES_DIRECCION_Y_OBRA,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_LECTURA_AUDITORIA,
  ROLES_INTERNOS,
  ROLES_APP,
  ROLES_RESTRINGIDOS_POR_OBRA,
  ROLES_APROBADOR,
};

describe('roles: fuente única', () => {
  it('cada grupo es un subconjunto sin duplicados de USER_ROLES', () => {
    for (const [nombre, grupo] of Object.entries(GRUPOS)) {
      expect(new Set(grupo).size, nombre).toBe(grupo.length);
      for (const r of grupo) expect(USER_ROLES, nombre).toContain(r);
    }
  });

  it('ROLES_INTERNOS son todos los roles salvo los externos', () => {
    const esperados = USER_ROLES.filter(
      (r) => !(ROLES_EXTERNOS as readonly UserRole[]).includes(r),
    );
    expect([...ROLES_INTERNOS].sort()).toEqual([...esperados].sort());
  });

  it('la matriz de segregación es incremental: dirección ⊂ administración ⊂ obra', () => {
    for (const r of ROLES_DIRECCION) expect(ROLES_ADMINISTRACION).toContain(r);
    for (const r of ROLES_ADMINISTRACION) expect(ROLES_OBRA).toContain(r);
  });

  it('ROLES_APROBADOR va de menor a mayor nivel', () => {
    const niveles = ROLES_APROBADOR.map((r) => NIVEL_ROL_APROBADOR[r]);
    expect(niveles).toEqual([...niveles].sort((a, b) => a - b));
    expect(Object.keys(NIVEL_ROL_APROBADOR).sort()).toEqual(
      [...ROLES_APROBADOR].sort(),
    );
  });
});

describe('tieneRol', () => {
  it('acepta miembros del grupo y rechaza el resto', () => {
    expect(tieneRol('gerente', ROLES_DIRECCION)).toBe(true);
    expect(tieneRol('administracion', ROLES_DIRECCION)).toBe(false);
  });

  it('devuelve false sin sesión o con un rol desconocido', () => {
    expect(tieneRol(null, ROLES_INTERNOS)).toBe(false);
    expect(tieneRol(undefined, ROLES_INTERNOS)).toBe(false);
    expect(tieneRol('superusuario', ROLES_INTERNOS)).toBe(false);
  });
});
