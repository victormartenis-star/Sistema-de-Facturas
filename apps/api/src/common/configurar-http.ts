import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';
import helmet from 'helmet';

export function configurarHttp(app: INestApplication): void {
  // Cabeceras de seguridad estándar (CSP, X-Content-Type-Options,
  // Strict-Transport-Security, X-Frame-Options…). `crossOriginResourcePolicy`
  // a `cross-origin`: esta API la consume el frontend desde otro origen
  // (puerto 3000 en local, otro dominio en staging), no solo peticiones
  // same-origin. Sin CSP propia todavía: la API sirve JSON, no HTML, así
  // que el CSP por defecto de helmet no bloquea nada real hoy; si el visor
  // de documentos (`GET /documents/:id/file`) empieza a incrustarse en un
  // <iframe> del frontend, revisar `frameguard`/CSP aquí primero.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Hasta 5.000 filas normalizadas. El resto de rutas conserva el límite de Nest.
  // Nest detecta su lector global por nombre. Evitamos registrar jsonParser directamente.
  const leerFilas = json({ limit: '512kb' });
  const importar: RequestHandler = (req, res, next) =>
    leerFilas(req, res, next);
  app.use('/contabilidad/importaciones', importar);
  app.enableCors({
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
    exposedHeaders: [
      'X-Request-Id',
      'Retry-After',
      'Idempotent-Replayed',
      'X-Budget-Warning',
      'X-Content-SHA256',
      'Content-Disposition',
    ],
  });
}
