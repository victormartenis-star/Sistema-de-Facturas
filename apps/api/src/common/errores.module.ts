import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { GlobalExceptionFilter } from './global-exception.filter';

/**
 * Registra el filtro global de errores. Un módulo propio para que
 * `AppModule` y el `TestAppModule` de las pruebas de integración lo
 * compartan igual que comparten los guards de `AuthModule`.
 */
@Module({
  providers: [{ provide: APP_FILTER, useClass: GlobalExceptionFilter }],
})
export class ErroresModule {}
