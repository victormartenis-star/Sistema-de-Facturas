import { describe, expect, it } from 'vitest';
import { userCreateSchema, userUpdateSchema } from './auth';
import {
  isPortalRole,
  isReadOnlyRole,
  USER_ROLE_LABELS,
  USER_ROLES,
} from './roles';

describe('rol lector', () => {
  it('está en USER_ROLES y conserva los roles anteriores', () => {
    expect([...USER_ROLES]).toEqual([
      'admin',
      'gerente',
      'administracion',
      'obra',
      'subcontrata',
      'cliente',
      'lector',
      'auditor',
    ]);
    expect(USER_ROLE_LABELS.lector).toBe('Lector (solo lectura)');
  });

  it('isReadOnlyRole solo es true para lector y auditor', () => {
    for (const role of USER_ROLES) {
      expect(isReadOnlyRole(role)).toBe(
        role === 'lector' || role === 'auditor',
      );
    }
  });

  it('lector no es un rol de portal', () => {
    expect(isPortalRole('lector')).toBe(false);
  });

  it('los esquemas de alta y edición de usuario aceptan role lector', () => {
    expect(
      userCreateSchema.safeParse({
        email: 'lector@test.dintel.es',
        password: 'Test1234!',
        fullName: 'Lector',
        role: 'lector',
      }).success,
    ).toBe(true);
    expect(userUpdateSchema.safeParse({ role: 'lector' }).success).toBe(true);
  });
});
