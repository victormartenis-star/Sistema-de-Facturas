import { Module } from '@nestjs/common';
import { AlmacenModule } from '../almacen/almacen.module';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { ComprasAvanzadasService } from './compras-avanzadas.service';
import { ComprasController } from './compras.controller';
import { ComprasService } from './compras.service';

/**
 * Procure-to-Pay: solicitudes, peticiones de ofertas, pedidos, recepciones,
 * hojas de entrada de servicios, anulación de recepciones y cuadre.
 */
@Module({
  imports: [
    PurchaseOrdersModule,
    AlmacenModule,
    InvoicesModule,
    ContabilidadModule,
    // Fase 22: umbrales P2P (solicitudes y hojas de servicio).
    AprobacionesModule,
  ],
  controllers: [ComprasController],
  providers: [ComprasService, ComprasAvanzadasService],
})
export class ComprasModule {}
