import { describe, expect, it } from 'vitest';
import { USER_ROLES } from './auth';
import { ACCIONES, accionPorMetodo, nivelDeRol, puede } from './rbac';

describe('rbac — niveles por rol', () => {
  it('todo rol tiene nivel asignado', () => {
    for (const role of USER_ROLES) {
      expect(nivelDeRol(role)).toBeDefined();
    }
  });

  it('admin es el único ADMIN', () => {
    const admins = USER_ROLES.filter((r) => nivelDeRol(r) === 'ADMIN');
    expect(admins).toEqual(['admin']);
  });

  it('gerente, administracion y obra son EDITOR; lector es VIEWER', () => {
    expect(nivelDeRol('gerente')).toBe('EDITOR');
    expect(nivelDeRol('administracion')).toBe('EDITOR');
    expect(nivelDeRol('obra')).toBe('EDITOR');
    expect(nivelDeRol('lector')).toBe('VIEWER');
  });
});

describe('rbac — puede()', () => {
  it('ADMIN puede todas las acciones', () => {
    for (const a of ACCIONES) expect(puede('admin', a)).toBe(true);
  });

  it('EDITOR lee, crea y edita, pero no elimina ni administra', () => {
    expect(puede('gerente', 'leer')).toBe(true);
    expect(puede('gerente', 'crear')).toBe(true);
    expect(puede('gerente', 'editar')).toBe(true);
    expect(puede('gerente', 'eliminar')).toBe(false);
    expect(puede('gerente', 'administrar')).toBe(false);
  });

  it('VIEWER solo lee', () => {
    expect(puede('lector', 'leer')).toBe(true);
    for (const a of ['crear', 'editar', 'eliminar', 'administrar'] as const) {
      expect(puede('lector', a)).toBe(false);
    }
  });

  it('sin rol o con rol desconocido no puede nada', () => {
    expect(puede(null, 'leer')).toBe(false);
    expect(puede(undefined, 'leer')).toBe(false);
    // @ts-expect-error rol que no existe (p. ej. token antiguo o manipulado)
    expect(puede('superusuario', 'leer')).toBe(false);
  });
});

describe('rbac — accionPorMetodo()', () => {
  it('mapea los métodos HTTP a acciones', () => {
    expect(accionPorMetodo('GET')).toBe('leer');
    expect(accionPorMetodo('head')).toBe('leer');
    expect(accionPorMetodo('POST')).toBe('crear');
    expect(accionPorMetodo('PUT')).toBe('editar');
    expect(accionPorMetodo('PATCH')).toBe('editar');
    expect(accionPorMetodo('DELETE')).toBe('eliminar');
  });

  it('un método desconocido exige el permiso más alto', () => {
    expect(accionPorMetodo('TRACE')).toBe('administrar');
  });
});
