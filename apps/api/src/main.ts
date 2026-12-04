import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { configurarHttp } from './common/configurar-http';
import { AppModule } from './app.module';
import { logger } from './common/logging/logger';
import { PinoNestLogger } from './common/logging/pino-nest-logger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(new PinoNestLogger());

  configurarHttp(app);

  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port);
  new Logger('Bootstrap').log(`API escuchando en http://localhost:${port}`);
}

bootstrap().catch((err: unknown) => {
  // Con bufferLogs un fallo de arranque podría perderse: se escribe siempre.
  logger.fatal({ err }, 'Fallo de arranque');
  process.exit(1);
});
