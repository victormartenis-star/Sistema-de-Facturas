import { describe, expect, it } from 'vitest';
import type { CuentasAnualesDto } from './aplicacion-resultado';
import {
  CODIGOS_NOTA,
  antiguedadPorTercero,
  archivosDeposito,
  avanzarConfirmacionSchema,
  cartaConfirmacion,
  checklistTransicion,
  conciliarConfirmacion,
  crearConfirmacionSchema,
  decidirAjusteAuditoriaSchema,
  efectoResultadoAjuste,
  errorAjusteAuditoria,
  notaInmovilizado,
  notaObligatoria,
  notaPeriodoMedioPago,
  notaPlantilla,
  notaSaldos,
  notaSituacionFiscal,
  revisarFormulacion,
  seleccionMuestra,
  textoInicialNota,
  type ContenidoCuentas,
} from './fase64';
import { transicion } from './maquina-estados';
import {
  periodosMediosTransaccional,
  pmpIcac,
  type OperacionPlazo,
} from './periodos-medios';

// Cifras sintéticas: ninguna es de una empresa real.
const apunte = (cuenta: string, debe: bigint, haber: bigint) => ({
  cuenta,
  debeCentimos: debe,
  haberCentimos: haber,
});

describe('notas de la memoria', () => {
  it('inmovilizado: movimiento y valor neto al céntimo', () => {
    const n = notaInmovilizado({
      coste: {
        inicial: 1000.1,
        aumentos: 500.05,
        disminuciones: 0.15,
        final: 1500,
      },
      amortizacion: {
        inicial: 100,
        aumentos: 50.01,
        disminuciones: 0,
        final: 150.01,
      },
    });
    expect(n.coste.altasCentimos).toBe(50_005n);
    expect(n.netoInicialCentimos).toBe(90_010n);
    expect(n.netoFinalCentimos).toBe(134_999n);
  });

  it('situación fiscal: tipo efectivo redondeado; sin beneficio no hay tipo', () => {
    const base = { modelo200Centimos: null };
    expect(
      notaSituacionFiscal({
        ...base,
        resultadoAntesImpuestosCentimos: 30_000n,
        resultadoCentimos: 20_000n,
      }),
    ).toMatchObject({
      gastoImpuestoCentimos: 10_000n,
      tipoEfectivoBps: 3_333n,
    });
    expect(
      notaSituacionFiscal({
        ...base,
        resultadoAntesImpuestosCentimos: -5n,
        resultadoCentimos: -5n,
      }),
    ).toMatchObject({ gastoImpuestoCentimos: 0n, tipoEfectivoBps: null });
  });

  it('periodo medio de pago: sin datos no inventa una variación', () => {
    const vacio = pmpIcac(
      periodosMediosTransaccional([], {
        desde: '2031-01-01',
        corte: '2031-12-31',
      }),
    );
    const n = notaPeriodoMedioPago(vacio, vacio);
    expect(n.variacionDias).toBeNull();
    expect(n.actual).toMatchObject({ cobertura: 'sin_datos', pmpDias: null });
    expect(
      notaPeriodoMedioPago(
        { ...vacio, pmpDias: 41n },
        { ...vacio, pmpDias: 45n },
      ).variacionDias,
    ).toBe(-4n);
  });

  it('plantilla por categoría y sexo, con lo que falta por informar', () => {
    const t = (
      categoria: string | null,
      sexo: string | null,
      baja?: string,
    ) => ({
      alta: '2030-01-01',
      baja: baja ?? null,
      categoria,
      sexo,
    });
    const n = notaPlantilla(
      [
        t('Oficial', 'H'),
        t('Oficial', 'M', '2031-06-30'),
        t(null, null),
        t('Peón', 'H', '2030-12-31'),
        { alta: null, baja: null, categoria: 'Oficial', sexo: 'H' },
      ],
      2031,
    );
    expect(n.categorias).toEqual([
      {
        categoria: 'Oficial',
        hombresCentesimas: 100n,
        mujeresCentesimas: 50n,
        sinInformarCentesimas: 0n,
        totalCentesimas: 150n,
      },
      expect.objectContaining({
        categoria: 'Sin categoría',
        sinInformarCentesimas: 100n,
      }),
    ]);
    expect(n).toMatchObject({
      totalCentesimas: 250n,
      sinFecha: 1,
      sinSexoCentesimas: 100n,
    });
  });

  it('saldos por prefijo y textos de partida sin cifras', () => {
    const n = notaSaldos(
      [
        { cuenta: '3000', nombre: 'A', importe: 10.1 },
        { cuenta: '4300', nombre: 'B', importe: 5 },
      ],
      ['3'],
    );
    expect(n.totalCentimos).toBe(1_010n);
    const p = {
      empresa: 'Sintética SL',
      ejercicio: 2031,
      modelo: 'normal',
    } as const;
    expect(textoInicialNota('bases_presentacion', p)).toContain(
      'modelo normal',
    );
    expect(textoInicialNota('inmovilizado', p)).toBe('');
  });
});

describe('formulación', () => {
  const notas = CODIGOS_NOTA.map((codigo) => ({ codigo, texto: 'Texto' }));
  const bien = {
    modelo: 'normal' as const,
    cerrado: true,
    balanceCuadra: true,
    coherente: true,
    conciliacionCuadra: true,
    notas,
    pmpCobertura: 'completa',
    trabajadoresSinFecha: 0,
    plantillaSinSexoCentesimas: 0n,
  };

  it('sin impedimentos si todo cuadra y hay texto', () => {
    expect(revisarFormulacion(bien)).toEqual({ impedimentos: [], avisos: [] });
  });

  it('enumera cada impedimento y separa los avisos', () => {
    const r = revisarFormulacion({
      ...bien,
      cerrado: false,
      balanceCuadra: false,
      coherente: false,
      conciliacionCuadra: null,
      notas: notas.map((n) =>
        n.codigo === 'plantilla' ? { ...n, texto: '  ' } : n,
      ),
      pmpCobertura: 'parcial',
      trabajadoresSinFecha: 1,
      plantillaSinSexoCentesimas: 1n,
    });
    expect(r.impedimentos).toEqual([
      { codigo: 'ejercicio_abierto' },
      { codigo: 'balance_descuadrado' },
      { codigo: 'estados_incoherentes' },
      { codigo: 'notas_vacias', notas: ['plantilla'] },
    ]);
    expect(r.avisos).toEqual([
      'conciliacion_pendiente',
      'pmp_parcial',
      'trabajadores_sin_fecha',
      'plantilla_sin_sexo',
    ]);
  });

  it('el informe de gestión solo se exige en el modelo normal', () => {
    expect(notaObligatoria('informe_gestion', 'abreviado')).toBe(false);
    const sinInforme = notas.filter((n) => n.codigo !== 'informe_gestion');
    expect(
      revisarFormulacion({ ...bien, modelo: 'abreviado', notas: sinInforme })
        .impedimentos,
    ).toEqual([]);
    expect(
      revisarFormulacion({ ...bien, notas: sinInforme }).impedimentos,
    ).toEqual([{ codigo: 'notas_vacias', notas: ['informe_gestion'] }]);
  });

  it('una edición formulada no vuelve a borrador ni una depositada cambia', () => {
    expect(() =>
      transicion('annual_account', 'formulada', 'borrador'),
    ).toThrow();
    expect(() =>
      transicion('annual_account', 'aprobada', 'sustituida'),
    ).toThrow();
    expect(() =>
      transicion('annual_account', 'depositada', 'aprobada'),
    ).toThrow();
  });

  it('el depósito identifica el modelo de verdad y enlaza las huellas', () => {
    const masa = { total: 0, cuentas: [] };
    const estados = {
      ejercicio: 2031,
      balance: {
        activoNoCorriente: masa,
        activoCorriente: masa,
        totalActivo: 0,
        patrimonioNeto: masa,
        resultadoEjercicio: 0,
        pasivoNoCorriente: masa,
        pasivoCorriente: masa,
        totalPatrimonioNetoYPasivo: 0,
        cuadra: true,
      },
      pyg: {
        partidas: [],
        resultadoExplotacion: 0,
        resultadoFinanciero: 0,
        resultadoAntesImpuestos: 0,
        resultado: 0,
      },
      ecpn: { filas: [] },
      efe: { explotacion: { capitalCorrienteDesglose: {} } },
      memoria: { indicadores: {}, notas: [], comprobaciones: [] },
      identificacion: {
        formato: 'f',
        empresa: 'Sintética SL',
        nif: null,
        ejercicio: 2031,
        fechaCierre: '2031-12-31',
        moneda: 'EUR',
        modelo: 'abreviado',
        marco: 'm',
      },
    } as unknown as CuentasAnualesDto;
    const contenido: ContenidoCuentas = {
      version: 'erp-dintel/cuentas-formuladas@1',
      ejercicio: 2031,
      edicion: 1,
      modelo: 'normal',
      cierreId: 'c',
      estados,
      notas: [
        {
          codigo: 'actividad',
          titulo: 'Actividad',
          texto: 'Obra',
          datos: null,
        },
      ],
    };
    const firma = { fecha: '2032-06-01', huella: 'h1', documentoHash: 'h2' };
    const a = archivosDeposito(contenido, firma);
    expect(a.map((x) => x.nombre)).toEqual([
      '1-identificacion.txt',
      '2-estados.csv',
      '3-memoria.txt',
      '4-aprobacion.txt',
    ]);
    expect(a[1].contenido).toContain('presentacion;modelo;normal');
    expect(a[3].contenido).toMatch(/h1[\s\S]*h2/);
    expect(archivosDeposito(contenido, firma)).toEqual(a);
  });
});

describe('lista PBC', () => {
  it('antigüedad: solo lo pendiente, por tercero y por signo', () => {
    const op = (
      terceroId: string,
      tipo: 'venta' | 'compra',
      dias: bigint,
      importe: bigint,
      estado = 'pendiente',
    ) =>
      ({
        terceroId,
        tipo,
        estado,
        diasVencidos: dias,
        importeCentimos: importe,
      }) as OperacionPlazo;
    const r = antiguedadPorTercero([
      op('b', 'venta', -1n, 100n),
      op('b', 'venta', 31n, 50n),
      op('b', 'venta', 5n, 999n, 'pagada'),
      op('b', 'compra', 91n, 7n),
    ]);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ tipo: 'compra', totalCentimos: 7n });
    expect(r[1]).toMatchObject({
      totalCentimos: 150n,
      tramos: { no_vencido: 100n, d31_60: 50n, d0_30: 0n },
    });
  });
});

describe('muestreo', () => {
  const poblacion = Array.from({ length: 200 }, (_, i) => ({ id: `doc-${i}` }));

  it('misma semilla, misma muestra, en cualquier orden de entrada', () => {
    const a = seleccionMuestra(poblacion, 25, 'auditor-1');
    expect(seleccionMuestra([...poblacion].reverse(), 25, 'auditor-1')).toEqual(
      a,
    );
    expect(new Set(a.map((x) => x.id)).size).toBe(25);
    expect(seleccionMuestra(poblacion, 25, 'auditor-2')).not.toEqual(a);
  });

  it('ampliar la muestra conserva lo ya elegido', () => {
    const a = seleccionMuestra(poblacion, 10, 's');
    expect(seleccionMuestra(poblacion, 20, 's').slice(0, 10)).toEqual(a);
  });

  it('reparte sin sesgo por posición', () => {
    let primeros = 0;
    for (let s = 0; s < 400; s++)
      primeros += seleccionMuestra(poblacion, 20, `s${s}`).filter(
        (x) => Number(x.id.slice(4)) < 100,
      ).length;
    // Se esperan 4000; con cinco desviaciones típicas de margen.
    expect(Math.abs(primeros - 4000)).toBeLessThan(220);
  });

  it('pide más que la población: la devuelve entera; cero no vale', () => {
    expect(seleccionMuestra(poblacion, 500, 's')).toHaveLength(200);
    expect(() => seleccionMuestra(poblacion, 0, 's')).toThrow(RangeError);
  });
});

describe('circularización', () => {
  it('conforme, con diferencia y conciliada al céntimo', () => {
    expect(
      conciliarConfirmacion({ librosCentimos: 100n, confirmadoCentimos: 100n }),
    ).toMatchObject({ conforme: true, conciliada: true });
    const dif = { librosCentimos: 10_000n, confirmadoCentimos: 9_000n };
    expect(
      conciliarConfirmacion({ ...dif, partidas: [{ importeCentimos: -999n }] }),
    ).toMatchObject({
      diferenciaCentimos: -1_000n,
      sinExplicarCentimos: -1n,
      conciliada: false,
    });
    expect(
      conciliarConfirmacion({
        ...dif,
        partidas: [{ importeCentimos: -1_500n }, { importeCentimos: 500n }],
      }).conciliada,
    ).toBe(true);
  });

  it('la carta al banco no anticipa el saldo', () => {
    const p = {
      empresa: 'Sintética SL',
      destinatario: 'Destino',
      fechaCorte: '2031-12-31',
      librosCentimos: 123_456n,
    };
    expect(cartaConfirmacion({ ...p, tipo: 'cliente' })).toContain('1234.56');
    expect(cartaConfirmacion({ ...p, tipo: 'banco' })).not.toContain('1234.56');
  });

  it('banco con cuenta y los demás con tercero', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const base = { ejercicio: 2031 };
    const vale = (d: object) =>
      crearConfirmacionSchema.safeParse({ ...base, ...d }).success;
    expect(vale({ tipo: 'banco', cuentaBancariaId: id })).toBe(true);
    expect(vale({ tipo: 'banco', terceroId: id })).toBe(false);
    expect(vale({ tipo: 'cliente' })).toBe(false);
    expect(vale({ tipo: 'abogado', terceroId: id })).toBe(true);
    expect(
      avanzarConfirmacionSchema.safeParse({
        accion: 'responder',
        fecha: '2032-02-01',
        documentoId: id,
        confirmadoCentimos: '10.5',
      }).success,
    ).toBe(false);
  });
});

describe('ajustes de auditoría', () => {
  it('exige cuadre, un solo lado e importe positivo', () => {
    const bien = [apunte('6940', 500n, 0n), apunte('4900', 0n, 500n)];
    expect(errorAjusteAuditoria('ajuste', bien)).toBeNull();
    expect(efectoResultadoAjuste(bien)).toBe(-500n);
    expect(errorAjusteAuditoria('ajuste', bien.slice(1))).toMatch(
      /dos apuntes/,
    );
    expect(
      errorAjusteAuditoria('ajuste', [bien[0], apunte('4900', 0n, 499n)]),
    ).toMatch(/no cuadran/);
    expect(
      errorAjusteAuditoria('ajuste', [bien[0], apunte('4900', 500n, 500n)]),
    ).toMatch(/debe o en el haber/);
    expect(
      errorAjusteAuditoria('ajuste', [...bien, apunte('4900', 0n, 0n)]),
    ).toMatch(/debe o en el haber/);
  });

  it('una reclasificación no toca el resultado', () => {
    expect(
      errorAjusteAuditoria('reclasificacion', [
        apunte('6230', 100n, 0n),
        apunte('6290', 0n, 100n),
      ]),
    ).toBeNull();
    expect(
      errorAjusteAuditoria('reclasificacion', [
        apunte('6230', 100n, 0n),
        apunte('4000', 0n, 100n),
      ]),
    ).toMatch(/resultado/);
  });

  it('rechazar o anular exige motivo', () => {
    const vale = (d: object) =>
      decidirAjusteAuditoriaSchema.safeParse(d).success;
    expect(vale({ estado: 'aceptado' })).toBe(true);
    expect(vale({ estado: 'rechazado' })).toBe(false);
    expect(vale({ estado: 'anulado', motivo: 'Duplicado' })).toBe(true);
  });
});

describe('transición al ERP como libro oficial', () => {
  const todo = {
    ejercicioAnteriorCerrado: true,
    aperturaContabilizada: true,
    conciliacionCuadra: true,
    numeracionCorrelativa: true,
    mesesParalelo: [10, 11, 12],
  };
  it('solo está lista si se cumple todo; lo que no se sabe no cuenta', () => {
    expect(checklistTransicion(todo).listo).toBe(true);
    expect(
      checklistTransicion({ ...todo, conciliacionCuadra: null }).listo,
    ).toBe(false);
    const r = checklistTransicion({ ...todo, mesesParalelo: [10, 12] });
    expect(r.listo).toBe(false);
    expect(r.puntos.filter((p) => !p.cumple).map((p) => p.codigo)).toEqual([
      'paralelo_ultimo_trimestre',
    ]);
  });
});
