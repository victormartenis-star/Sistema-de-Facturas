import { describe, expect, it } from 'vitest';
import { READ_ONLY_ROLES, USER_ROLES, type UserRole } from './roles';
import { ACCIONES_UI, RECURSOS_UI, can } from './capacidades';

describe('can', () => {
  it('sin rol no se permite nada', () => {
    for (const a of ACCIONES_UI) {
      expect(can(null, a, 'factura')).toBe(false);
      expect(can(undefined, a)).toBe(false);
    }
  });

  it('el lector solo puede exportar', () => {
    for (const a of ACCIONES_UI) {
      for (const r of RECURSOS_UI) {
        expect(can('lector', a, r)).toBe(a === 'exportar');
      }
    }
  });

  it('todo rol de solo lectura cumple lo mismo', () => {
    for (const rol of READ_ONLY_ROLES) {
      for (const a of ACCIONES_UI) {
        if (a !== 'exportar') expect(can(rol, a)).toBe(false);
      }
    }
  });

  it('admin, gerente y administracion pueden todo (salvo cerrar el ejercicio, los maestros de control analítico y la tarifa interna)', () => {
    for (const rol of ['admin', 'gerente', 'administracion'] as UserRole[]) {
      for (const a of ACCIONES_UI) {
        for (const r of RECURSOS_UI) {
          // Segregación: el cierre del ejercicio, los maestros/ejecuciones
          // del control analítico y fijar la tarifa interna de maquinaria son
          // de admin y gerente, como en la API (`@Roles('admin', 'gerente')`).
          const esperado =
            !(
              rol === 'administracion' &&
              (r === 'cierre_ejercicio' ||
                r === 'reapertura_periodo' ||
                r === 'umbral_presupuesto' ||
                (r === 'modificacion_presupuesto' && a === 'cambiarEstado') ||
                (r === 'periodificacion_complementaria' &&
                  a === 'cambiarEstado') ||
                (r === 'periodificacion' && a === 'cambiarEstado') ||
                (r === 'revaloracion_divisas' && a === 'cambiarEstado') ||
                (r === 'devengo_intereses_poliza' && a === 'cambiarEstado') ||
                (r === 'devengo_cierre' && a === 'cambiarEstado') ||
                (r === 'economia_obra' && a === 'cambiarEstado') ||
                (r === 'compra_estrategica' && a === 'cambiarEstado') ||
                (r === 'contratacion_publica' && a === 'cambiarEstado') ||
                (r === 'comercial' && a === 'cambiarEstado') ||
                (r === 'plan_financiero' && a === 'cambiarEstado') ||
                r === 'comite_obra' ||
                r === 'control_analitico' ||
                r === 'tarifa_interna' ||
                r === 'cae' ||
                r === 'personal_obra' ||
                r === 'acta_firma' ||
                r === 'regla_liquidacion')
            ) || a === 'exportar';
          expect(can(rol, a, r)).toBe(esperado);
        }
      }
    }
  });

  it('el rol obra no rectifica ni devuelve', () => {
    expect(can('obra', 'crear', 'factura')).toBe(true);
    expect(can('obra', 'cambiarEstado', 'albaran')).toBe(true);
    expect(can('obra', 'rectificar', 'factura')).toBe(false);
    expect(can('obra', 'rectificar', 'certificacion')).toBe(false);
    expect(can('obra', 'crear', 'transporte_fiscal')).toBe(true);
    expect(can('obra', 'cambiarEstado', 'factura_b2b')).toBe(false);
    expect(can('obra', 'crear', 'aplicacion_cobro')).toBe(false);
    expect(can('administracion', 'cambiarEstado', 'aplicacion_cobro')).toBe(
      true,
    );
    expect(can('lector', 'anular', 'aplicacion_cobro')).toBe(false);
    expect(can('obra', 'crear', 'propuesta_pago')).toBe(false);
    expect(can('obra', 'crear', 'personal_productividad')).toBe(false);
    expect(can('lector', 'anular', 'personal_productividad')).toBe(false);
    expect(can('administracion', 'anular', 'personal_productividad')).toBe(
      true,
    );
    expect(can('gerente', 'cambiarEstado', 'propuesta_pago')).toBe(true);
    expect(can('obra', 'devolver', 'albaran')).toBe(false);
    expect(can('obra', 'crear', 'revaloracion_divisas')).toBe(false);
    expect(can('lector', 'crear', 'revaloracion_divisas')).toBe(false);
    expect(can('administracion', 'crear', 'revaloracion_divisas')).toBe(true);
    expect(can('administracion', 'cambiarEstado', 'revaloracion_divisas')).toBe(
      false,
    );
    expect(can('obra', 'crear', 'devengo_intereses_poliza')).toBe(false);
    expect(can('lector', 'crear', 'devengo_intereses_poliza')).toBe(false);
    expect(can('administracion', 'crear', 'devengo_intereses_poliza')).toBe(
      true,
    );
    expect(
      can('administracion', 'cambiarEstado', 'devengo_intereses_poliza'),
    ).toBe(false);
    expect(can('gerente', 'cambiarEstado', 'devengo_intereses_poliza')).toBe(
      true,
    );
    expect(can('gerente', 'cambiarEstado', 'revaloracion_divisas')).toBe(true);
    expect(can('administracion', 'crear', 'devengo_cierre')).toBe(true);
    expect(can('administracion', 'cambiarEstado', 'devengo_cierre')).toBe(
      false,
    );
    expect(can('lector', 'crear', 'devengo_cierre')).toBe(false);
    expect(can('obra', 'crear', 'devengo_cierre')).toBe(false);
  });

  it('los roles de portal no ven acciones', () => {
    for (const rol of ['subcontrata', 'cliente'] as UserRole[]) {
      for (const a of ACCIONES_UI) expect(can(rol, a, 'factura')).toBe(false);
    }
  });

  it('contabilidad: solo admin, gerente y administración la mutan', () => {
    expect(can('administracion', 'crear', 'contabilidad')).toBe(true);
    expect(can('gerente', 'anular', 'contabilidad')).toBe(true);
    expect(can('obra', 'crear', 'contabilidad')).toBe(false);
    expect(can('lector', 'exportar', 'contabilidad')).toBe(true);
  });

  it('Fase 20: PRL/asignaciones para jefe de obra; CAE y control solo admin y gerente', () => {
    expect(can('obra', 'crear', 'personal_obra')).toBe(true);
    expect(can('administracion', 'crear', 'personal_obra')).toBe(false);
    expect(can('obra', 'crear', 'cae')).toBe(false);
    expect(can('gerente', 'cambiarEstado', 'cae')).toBe(true);
    expect(can('lector', 'exportar', 'cae')).toBe(true);
  });

  it('Fase 21: firmar actas solo dirección; contratos de obra fuera del rol obra', () => {
    expect(can('obra', 'cambiarEstado', 'acta_firma')).toBe(false);
    expect(can('administracion', 'cambiarEstado', 'acta_firma')).toBe(false);
    expect(can('gerente', 'cambiarEstado', 'acta_firma')).toBe(true);
    expect(can('obra', 'crear', 'contrato_obra')).toBe(false);
    expect(can('administracion', 'editar', 'contrato_obra')).toBe(true);
    expect(can('lector', 'exportar', 'contrato_obra')).toBe(true);
  });

  it('Fase 28: e-factura y liquidación automática fuera del rol obra; reglas solo dirección', () => {
    expect(can('obra', 'crear', 'factura_electronica')).toBe(false);
    expect(can('administracion', 'cambiarEstado', 'factura_electronica')).toBe(
      true,
    );
    expect(can('obra', 'cambiarEstado', 'liquidacion_automatica')).toBe(false);
    expect(
      can('administracion', 'cambiarEstado', 'liquidacion_automatica'),
    ).toBe(true);
    expect(can('administracion', 'crear', 'regla_liquidacion')).toBe(false);
    expect(can('gerente', 'editar', 'regla_liquidacion')).toBe(true);
    expect(can('lector', 'exportar', 'factura_electronica')).toBe(true);
  });

  it('Fase 29: escenarios what-if de administración, nunca del rol obra ni del lector', () => {
    expect(can('obra', 'crear', 'escenario_what_if')).toBe(false);
    expect(can('lector', 'crear', 'escenario_what_if')).toBe(false);
    expect(can('administracion', 'crear', 'escenario_what_if')).toBe(true);
    expect(can('gerente', 'editar', 'escenario_what_if')).toBe(true);
  });

  it('cubre todos los roles definidos', () => {
    for (const rol of USER_ROLES) {
      expect(typeof can(rol, 'crear')).toBe('boolean');
    }
  });
});
