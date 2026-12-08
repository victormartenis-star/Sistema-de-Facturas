import PDFDocument from 'pdfkit';

/** Todo lo que imprime una certificación, ya calculado (sin consultas aquí). */
export interface CertificacionPdfData {
  empresa: { nombre: string; nif: string };
  obra: { codigo: string; nombre: string };
  certificacion: {
    numero: number;
    fecha: string;
    estado: string;
    pctOrigen: number;
    contratoVigente: number;
    acumuladoOrigen: number;
    anterior: number;
    periodo: number;
    retencionPct: number;
    retencion: number;
    notas: string | null;
  };
  lineas: {
    codigo: string;
    descripcion: string;
    ud: string;
    importePresupuesto: number;
    pctOrigen: number;
    importeOrigen: number;
    periodo: number;
  }[];
  factura: {
    numero: string;
    cliente: string;
    base: number;
    iva: number;
    total: number;
    isp: boolean;
  } | null;
}

/**
 * Número en formato español con separador de miles siempre (8.437,50).
 * A mano y no con `Intl`: con es-ES, Intl no agrupa las cifras de cuatro
 * dígitos (8437,50), y el resultado no depende del ICU del servidor.
 */
function miles(n: number, decimales = 2): string {
  const [entera, dec] = Math.abs(n).toFixed(decimales).split('.');
  const signo =
    n < 0 && Number(Math.abs(n).toFixed(decimales)) !== 0 ? '-' : '';
  return `${signo}${entera.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}
const eur = { format: (n: number) => `${miles(n)} €` };
const pct = { format: (n: number) => miles(n) };
const fecha = (iso: string) => iso.split('-').reverse().join('/');

const MARGEN = 50;
const GRIS = '#555555';

/**
 * Certificación de obra en PDF (A4). Todos los importes llegan ya
 * calculados por `computeCertification` (`@erp/shared`): aquí solo se
 * maquetan, para que el papel y la base de datos digan siempre lo mismo.
 */
export function generarPdfCertificacion(
  d: CertificacionPdfData,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGEN,
      info: {
        Title: `Certificación nº ${d.certificacion.numero} — ${d.obra.codigo}`,
        Author: d.empresa.nombre,
      },
    });
    const partes: Buffer[] = [];
    doc.on('data', (c: Buffer) => partes.push(c));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const ancho = doc.page.width - MARGEN * 2;

    // ── Cabecera
    doc.font('Helvetica-Bold').fontSize(16).text(d.empresa.nombre);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(GRIS)
      .text(`NIF ${d.empresa.nif}`);
    doc.moveDown(1.2).fillColor('black');
    doc
      .font('Helvetica-Bold')
      .fontSize(14)
      .text(`CERTIFICACIÓN DE OBRA Nº ${d.certificacion.numero}`, {
        align: 'center',
      });
    doc
      .font('Helvetica')
      .fontSize(10)
      .text(`Obra ${d.obra.codigo} — ${d.obra.nombre}`, { align: 'center' })
      .text(`Fecha: ${fecha(d.certificacion.fecha)}`, { align: 'center' });
    if (d.certificacion.estado === 'borrador') {
      doc
        .moveDown(0.3)
        .fillColor('#B00020')
        .font('Helvetica-Bold')
        .text('BORRADOR — sin validez hasta su facturación', {
          align: 'center',
        })
        .fillColor('black');
    }
    doc.moveDown(1.5);

    // ── Cuadro económico a origen
    const c = d.certificacion;
    const filas: [string, string, boolean?][] = [
      [
        'Importe de contrato vigente (con modificados)',
        eur.format(c.contratoVigente),
      ],
      ['Porcentaje ejecutado a origen', `${pct.format(c.pctOrigen)} %`],
      ['Importe ejecutado a origen', eur.format(c.acumuladoOrigen)],
      ['A deducir: certificado anterior', eur.format(-c.anterior)],
      ['IMPORTE DE ESTA CERTIFICACIÓN', eur.format(c.periodo), true],
      [
        `Retención de garantía (${pct.format(c.retencionPct)} %)`,
        eur.format(-c.retencion),
      ],
    ];
    seccion(doc, 'Resumen económico (sin IVA)');
    for (const [concepto, importe, destacado] of filas) {
      const y = doc.y;
      doc.font(destacado ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      doc.text(concepto, MARGEN, y, { width: ancho - 140 });
      doc.text(importe, MARGEN + ancho - 140, y, {
        width: 140,
        align: 'right',
      });
      doc.moveDown(0.4);
    }

    // ── Detalle por partida
    if (d.lineas.length > 0) {
      doc.moveDown(0.8);
      seccion(doc, 'Detalle por partida');
      const cols = [
        { t: 'Código', w: 60, a: 'left' as const },
        {
          t: 'Descripción',
          w: ancho - 60 - 30 - 80 - 45 - 80 - 80,
          a: 'left' as const,
        },
        { t: 'Ud', w: 30, a: 'left' as const },
        { t: 'Presupuesto', w: 80, a: 'right' as const },
        { t: '% orig.', w: 45, a: 'right' as const },
        { t: 'A origen', w: 80, a: 'right' as const },
        { t: 'Periodo', w: 80, a: 'right' as const },
      ];
      const fila = (valores: string[], negrita = false) => {
        if (doc.y > doc.page.height - MARGEN - 40) doc.addPage();
        const y = doc.y;
        let x = MARGEN;
        doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        let alto = 0;
        valores.forEach((v, i) => {
          doc.text(v, x, y, { width: cols[i].w - 4, align: cols[i].a });
          alto = Math.max(alto, doc.y - y);
          x += cols[i].w;
        });
        doc.y = y + alto + 3;
      };
      fila(
        cols.map((col) => col.t),
        true,
      );
      for (const l of d.lineas) {
        fila([
          l.codigo,
          l.descripcion,
          l.ud,
          eur.format(l.importePresupuesto),
          pct.format(l.pctOrigen),
          eur.format(l.importeOrigen),
          eur.format(l.periodo),
        ]);
      }
    }

    // ── Factura emitida
    if (d.factura) {
      doc.moveDown(1);
      seccion(doc, `Factura ${d.factura.numero} — ${d.factura.cliente}`);
      const f = d.factura;
      const filasF: [string, string][] = [
        ['Base imponible', eur.format(f.base)],
        [
          f.isp ? 'IVA (inversión del sujeto pasivo)' : 'IVA',
          eur.format(f.iva),
        ],
        ['Total factura', eur.format(f.total)],
      ];
      for (const [concepto, importe] of filasF) {
        const y = doc.y;
        doc.font('Helvetica').fontSize(10);
        doc.text(concepto, MARGEN, y, { width: ancho - 140 });
        doc.text(importe, MARGEN + ancho - 140, y, {
          width: 140,
          align: 'right',
        });
        doc.moveDown(0.4);
      }
      if (f.isp) {
        doc
          .fontSize(8)
          .fillColor(GRIS)
          .text(
            'Operación con inversión del sujeto pasivo conforme al art. 84.Uno.2º.f) de la Ley 37/1992 del IVA.',
            MARGEN,
            doc.y,
            { width: ancho },
          )
          .fillColor('black');
      }
    }

    if (c.notas) {
      doc.moveDown(1);
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(GRIS)
        // x y ancho explícitos: tras un texto alineado a la derecha, PDFKit
        // seguiría escribiendo en esa columna estrecha.
        .text(c.notas, MARGEN, doc.y, { width: ancho })
        .fillColor('black');
    }

    // ── Firmas
    if (doc.y > doc.page.height - MARGEN - 110) doc.addPage();
    doc.moveDown(3);
    const y = doc.y;
    const anchoFirma = ancho / 3;
    ['La Dirección Facultativa', 'El Contratista', 'La Propiedad'].forEach(
      (rol, i) => {
        const x = MARGEN + i * anchoFirma;
        doc
          .moveTo(x + 10, y + 50)
          .lineTo(x + anchoFirma - 10, y + 50)
          .strokeColor('#999999')
          .stroke();
        doc
          .font('Helvetica')
          .fontSize(9)
          .text(rol, x, y + 55, { width: anchoFirma, align: 'center' });
      },
    );

    doc.end();
  });
}

function seccion(doc: PDFKit.PDFDocument, titulo: string): void {
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(titulo.toUpperCase(), MARGEN)
    .moveDown(0.3);
  doc
    .moveTo(MARGEN, doc.y)
    .lineTo(doc.page.width - MARGEN, doc.y)
    .strokeColor('#cccccc')
    .stroke()
    .moveDown(0.5);
}
