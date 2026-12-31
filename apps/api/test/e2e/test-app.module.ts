import { Module } from '@nestjs/common';
import { AlertsModule } from '../../src/alerts/alerts.module';
import { BankReconciliationModule } from '../../src/modules/bank-reconciliation/bank-reconciliation.module';
import { SearchModule } from '../../src/search/search.module';
import { InformesModule } from '../../src/modules/informes/informes.module';
import { AuditModule } from '../../src/audit/audit.module';
import { AuthModule } from '../../src/auth/auth.module';
import { BudgetsModule } from '../../src/budgets/budgets.module';
import { CertificationsModule } from '../../src/certifications/certifications.module';
import { ContactsModule } from '../../src/contacts/contacts.module';
import { CopilotoModule } from '../../src/copiloto/copiloto.module';
import { CostControlModule } from '../../src/cost-control/cost-control.module';
import { ExportsModule } from '../../src/exports/exports.module';
import { DashboardModule } from '../../src/dashboard/dashboard.module';
import { CommonModule } from '../../src/common/common.module';
import { DbModule } from '../../src/db/db.module';
import { DeliveryNotesModule } from '../../src/delivery-notes/delivery-notes.module';
import { DocumentsModule } from '../../src/documents/documents.module';
import { BimModule } from '../../src/modules/bim/bim.module';
import { ContractAiModule } from '../../src/modules/contract-ai/contract-ai.module';
import { InvestorsModule } from '../../src/modules/investors/investors.module';
import { RealEstateModule } from '../../src/modules/real-estate/real-estate.module';
import { OfflineFieldModule } from '../../src/modules/offline-field/offline-field.module';
import { ComparativosModule } from '../../src/modules/comparativos/comparativos.module';
import { EquiposModule } from '../../src/modules/equipos/equipos.module';
import { TrabajadoresModule } from '../../src/modules/trabajadores/trabajadores.module';
import { ESignatureModule } from '../../src/modules/e-signature/e-signature.module';
import { FleetIotModule } from '../../src/modules/fleet-iot/fleet-iot.module';
import { EsgModule } from '../../src/modules/esg/esg.module';
import { PartesDiariosModule } from '../../src/modules/partes-diarios/partes-diarios.module';
import { LaboralModule } from '../../src/modules/laboral/laboral.module';
import { OcrModule } from '../../src/ocr/ocr.module';
import { PhasesModule } from '../../src/phases/phases.module';
import { PermisosModule } from '../../src/modules/permisos/permisos.module';
import { IncidenciasPRLModule } from '../../src/modules/incidencias-prl/incidencias-prl.module';
import { ActasRecepcionModule } from '../../src/modules/actas-recepcion/actas-recepcion.module';
import { ContratosObraModule } from '../../src/modules/contratos-obra/contratos-obra.module';
import { ProjectsModule } from '../../src/projects/projects.module';
import { PurchaseOrdersModule } from '../../src/purchase-orders/purchase-orders.module';
import { TreasuryModule } from '../../src/treasury/treasury.module';
import { ContabilidadModule } from '../../src/contabilidad/contabilidad.module';
import { ActivosModule } from '../../src/activos/activos.module';
import { AlmacenModule } from '../../src/almacen/almacen.module';
import { AprobacionesModule } from '../../src/aprobaciones/aprobaciones.module';
import { HoldingModule } from '../../src/holding/holding.module';
import { ControlAnaliticoModule } from '../../src/control-analitico/control-analitico.module';
import { CierreModule } from '../../src/cierre/cierre.module';
import { RevaloracionDivisasModule } from '../../src/revaloracion-divisas/revaloracion-divisas.module';
import { DevengoInteresesPolizasModule } from '../../src/devengo-intereses-polizas/devengo-intereses-polizas.module';
import { PlanCostesModule } from '../../src/plan-costes/plan-costes.module';
import { LibroMayorModule } from '../../src/libro-mayor/libro-mayor.module';
import { Fase53Module } from '../../src/fase53/fase53.module';
import { AnalisisFinancieroModule } from '../../src/analisis-financiero/analisis-financiero.module';
import { Fase55Module } from '../../src/fase55/fase55.module';
import { Fase56Module } from '../../src/fase56/fase56.module';
import { Fase62Module } from '../../src/fase62/fase62.module';
import { Fase57Module } from '../../src/fase57/fase57.module';
import { Fase63Module } from '../../src/fase63/fase63.module';
import { Fase64Module } from '../../src/fase64/fase64.module';
import { Fase60Module } from '../../src/fase60/fase60.module';
import { Fase65Module } from '../../src/fase65/fase65.module';
import { Fase66Module } from '../../src/fase66/fase66.module';
import { Fase67Module } from '../../src/fase67/fase67.module';
import { Fase68Module } from '../../src/fase68/fase68.module';
import { Fase69Module } from '../../src/fase69/fase69.module';
import { Fase58Module } from '../../src/fase58/fase58.module';
import { Fase59Module } from '../../src/fase59/fase59.module';
import { Fase42Module } from '../../src/fase42/fase42.module';
import { Fase70Module } from '../../src/fase70/fase70.module';
import { Fase71Module } from '../../src/fase71/fase71.module';
import { Fase72Module } from '../../src/fase72/fase72.module';
import { WipModule } from '../../src/wip/wip.module';
import { AvalesModule } from '../../src/avales/avales.module';
import { CarteraModule } from '../../src/cartera/cartera.module';
import { ComprasModule } from '../../src/compras/compras.module';
import { ProjectSystemModule } from '../../src/project-system/project-system.module';
import { TalonesModule } from '../../src/talones/talones.module';
import { BancaModule } from '../../src/banca/banca.module';
import { FacturacionB2bModule } from '../../src/facturacion-b2b/facturacion-b2b.module';
import { AplicacionCobrosModule } from '../../src/aplicacion-cobros/aplicacion-cobros.module';
import { EamModule } from '../../src/eam/eam.module';
import { GrcModule } from '../../src/grc/grc.module';
import { UsersModule } from '../../src/users/users.module';
import { SubcontratasModule } from '../../src/modules/subcontratas/subcontratas.module';

/**
 * Módulo raíz recortado para las pruebas de integración: los mismos
 * módulos reales de negocio y de identidad que `AppModule` (mismos guards
 * globales — `JwtAuthGuard`/`RolesGuard`, vienen con `AuthModule` —, mismo
 * `RequestContextInterceptor`), pero **sin** `HealthModule`,
 * `MetricsModule` ni `ThrottlerModule`: `health.e2e-spec.ts` y
 * `metrics.e2e-spec.ts` los montan en su propio módulo de pruebas aparte
 * (no necesitan auth ni el resto de negocio, y así no le suman peso de
 * arranque — registro de Prometheus incluido — a los demás specs).
 *
 * `ProveedoresModule` ya NO se excluye (Fase 11, 14-sep-2026): su
 * `schema.ts` era un error de sintaxis real de otro proceso concurrente,
 * resuelto por esa misma sesión — hoy compila limpio y además
 * `InvoicesModule`/`PurchaseOrdersModule` lo importan directamente (guard
 * de compliance PRL, `assertAptoParaPago`), así que entra transitivamente
 * sin listarlo aquí aparte.
 *
 * `OcrModule`/`CopilotoModule`/`ContractAiModule`/`InformesModule` llaman a
 * la API de Anthropic, pero sus puntos de entrada que la tocarían de verdad
 * (`ValidationService.reprocess()`, `CopilotoService.query()`/`queryStream()`,
 * `ContractAiService.auditar()`, `InformesService.generarMensual()`)
 * comprueban `ANTHROPIC_API_KEY` primero y degradan o devuelven 400 si
 * falta — sin llamada de red real en ningún test siempre que el spec la
 * quite explícitamente de `process.env` (el `.env` de desarrollo local sí
 * trae una clave real; `copiloto.e2e-spec.ts`, `contract-ai.e2e-spec.ts` e
 * `informes.e2e-spec.ts` la borran en su `beforeAll`).
 * `OcrWorker.onApplicationBootstrap()` hace el mismo chequeo antes de
 * arrancar su `setInterval`, así que tampoco deja un timer vivo en los tests.
 *
 * Un módulo nuevo de negocio en `AppModule` que las pruebas de
 * integración deban ejercitar hay que añadirlo aquí también a mano.
 */
@Module({
  imports: [
    CommonModule,
    DbModule,
    ESignatureModule, // sin spec propio: lo ejercita audit-servicios.e2e-spec.ts (auditoría en transacción)
    FleetIotModule, // ídem
    AuditModule,
    AuthModule,
    ProjectsModule,
    ContactsModule,
    PhasesModule,
    BudgetsModule,
    CertificationsModule, // importa InvoicesModule (-> ComplianceModule, ProveedoresModule) y ChangeOrdersModule (bloqueo de certificación)
    ComparativosModule,
    PartesDiariosModule,
    LaboralModule,
    EquiposModule,
    TrabajadoresModule,
    EsgModule,
    BimModule,
    ContractAiModule,
    InvestorsModule,
    RealEstateModule,
    OfflineFieldModule,
    CostControlModule,
    ExportsModule,
    PurchaseOrdersModule, // importa ProveedoresModule (guard PRL)
    DeliveryNotesModule,
    DocumentsModule,
    OcrModule, // importa DocumentsModule (de nuevo, Nest lo deduplica) e InvoicesModule
    TreasuryModule,
    ContabilidadModule,
    ActivosModule,
    AlmacenModule,
    AprobacionesModule,
    HoldingModule,
    ControlAnaliticoModule,
    CierreModule,
    RevaloracionDivisasModule,
    DevengoInteresesPolizasModule,
    PlanCostesModule,
    LibroMayorModule,
    Fase53Module,
    AnalisisFinancieroModule,
    Fase55Module,
    Fase56Module,
    Fase62Module,
    Fase57Module,
    Fase63Module,
    Fase64Module,
    Fase60Module,
    Fase65Module,
    Fase66Module,
    Fase67Module,
    Fase68Module,
    Fase69Module,
    Fase58Module,
    Fase59Module,
    Fase42Module,
    Fase70Module,
    Fase71Module,
    Fase72Module,
    WipModule,
    AvalesModule,
    CarteraModule,
    ComprasModule,
    TalonesModule,
    BancaModule,
    FacturacionB2bModule,
    AplicacionCobrosModule,
    EamModule,
    GrcModule,
    ProjectSystemModule,
    DashboardModule,
    CopilotoModule,
    UsersModule,
    PermisosModule,
    IncidenciasPRLModule,
    ActasRecepcionModule,
    ContratosObraModule,
    AlertsModule,
    BankReconciliationModule,
    SearchModule,
    InformesModule,
    SubcontratasModule, // importa ProveedoresModule (PRL al aprobar y pagar)
  ],
})
export class TestAppModule {}
