import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BudgetsModule } from './budgets/budgets.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UsersModule } from './users/users.module';
import { CopilotoModule } from './copiloto/copiloto.module';
import { CategoriesModule } from './categories/categories.module';
import { CertificationsModule } from './certifications/certifications.module';
import { ComplianceModule } from './compliance/compliance.module';
import { ComparativosModule } from './modules/comparativos/comparativos.module';
import { ContactsModule } from './contacts/contacts.module';
import { CostControlModule } from './cost-control/cost-control.module';
import { ExportsModule } from './exports/exports.module';
import { CommonModule } from './common/common.module';
import { DbModule } from './db/db.module';
import { DeliveryNotesModule } from './delivery-notes/delivery-notes.module';
import { DocumentsModule } from './documents/documents.module';
import { HealthModule } from './health/health.module';
import { InvoicesModule } from './invoices/invoices.module';
import { MetricsModule } from './metrics/metrics.module';
import { OcrModule } from './ocr/ocr.module';
import { PartesDiariosModule } from './modules/partes-diarios/partes-diarios.module';
import { LaboralModule } from './modules/laboral/laboral.module';
import { PhasesModule } from './phases/phases.module';
import { ProjectsModule } from './projects/projects.module';
import { ProveedoresModule } from './modules/proveedores/proveedores.module';
import { SubcontratasModule } from './modules/subcontratas/subcontratas.module';
import { PermisosModule } from './modules/permisos/permisos.module';
import { ContratosObraModule } from './modules/contratos-obra/contratos-obra.module';
import { ActasRecepcionModule } from './modules/actas-recepcion/actas-recepcion.module';
import { IncidenciasPRLModule } from './modules/incidencias-prl/incidencias-prl.module';
import { EquiposModule } from './modules/equipos/equipos.module';
import { TrabajadoresModule } from './modules/trabajadores/trabajadores.module';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module';
import { TreasuryModule } from './treasury/treasury.module';
import { ContabilidadModule } from './contabilidad/contabilidad.module';
import { ActivosModule } from './activos/activos.module';
import { AlmacenModule } from './almacen/almacen.module';
import { CarteraModule } from './cartera/cartera.module';
import { ComprasModule } from './compras/compras.module';
import { ProjectSystemModule } from './project-system/project-system.module';
import { TalonesModule } from './talones/talones.module';
import { BancaModule } from './banca/banca.module';
import { FacturacionB2bModule } from './facturacion-b2b/facturacion-b2b.module';
import { AplicacionCobrosModule } from './aplicacion-cobros/aplicacion-cobros.module';
import { EamModule } from './eam/eam.module';
import { GrcModule } from './grc/grc.module';
import { AprobacionesModule } from './aprobaciones/aprobaciones.module';
import { HoldingModule } from './holding/holding.module';
import { ControlAnaliticoModule } from './control-analitico/control-analitico.module';
import { CierreModule } from './cierre/cierre.module';
import { RevaloracionDivisasModule } from './revaloracion-divisas/revaloracion-divisas.module';
import { DevengoInteresesPolizasModule } from './devengo-intereses-polizas/devengo-intereses-polizas.module';
import { PlanCostesModule } from './plan-costes/plan-costes.module';
import { LibroMayorModule } from './libro-mayor/libro-mayor.module';
import { Fase53Module } from './fase53/fase53.module';
import { AnalisisFinancieroModule } from './analisis-financiero/analisis-financiero.module';
import { Fase55Module } from './fase55/fase55.module';
import { Fase56Module } from './fase56/fase56.module';
import { Fase62Module } from './fase62/fase62.module';
import { Fase57Module } from './fase57/fase57.module';
import { Fase63Module } from './fase63/fase63.module';
import { Fase64Module } from './fase64/fase64.module';
import { Fase60Module } from './fase60/fase60.module';
import { Fase65Module } from './fase65/fase65.module';
import { Fase66Module } from './fase66/fase66.module';
import { Fase67Module } from './fase67/fase67.module';
import { Fase68Module } from './fase68/fase68.module';
import { Fase69Module } from './fase69/fase69.module';
import { Fase58Module } from './fase58/fase58.module';
import { Fase59Module } from './fase59/fase59.module';
import { Fase42Module } from './fase42/fase42.module';
import { Fase70Module } from './fase70/fase70.module';
import { Fase71Module } from './fase71/fase71.module';
import { Fase72Module } from './fase72/fase72.module';
import { WipModule } from './wip/wip.module';
import { AvalesModule } from './avales/avales.module';
import { EsgModule } from './modules/esg/esg.module';
import { FleetIotModule } from './modules/fleet-iot/fleet-iot.module';
import { ChangeOrdersModule } from './modules/change-orders/change-orders.module';
import { ESignatureModule } from './modules/e-signature/e-signature.module';
import { BimModule } from './modules/bim/bim.module';
import { ContractAiModule } from './modules/contract-ai/contract-ai.module';
import { InvestorsModule } from './modules/investors/investors.module';
import { RealEstateModule } from './modules/real-estate/real-estate.module';
import { OfflineFieldModule } from './modules/offline-field/offline-field.module';
import { AlertsModule } from './alerts/alerts.module';
import { BankReconciliationModule } from './modules/bank-reconciliation/bank-reconciliation.module';
import { SearchModule } from './search/search.module';
import { InformesModule } from './modules/informes/informes.module';

@Module({
  imports: [
    // Límite global por defecto: 100 peticiones/min por IP. Rutas concretas
    // pueden apretar el límite con `@Throttle({ default: { limit, ttl } })`
    // — ver `POST /auth/login`, a 5/min. Va antes que AuthModule en la
    // lista: el orden de import determina el orden de los guards globales,
    // y conviene rechazar por exceso de peticiones antes de gastar tiempo
    // verificando el JWT.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
    CommonModule,
    DbModule,
    AuditModule,
    AuthModule,
    HealthModule,
    MetricsModule,
    ProjectsModule,
    ContactsModule,
    CategoriesModule,
    DocumentsModule,
    PhasesModule,
    InvoicesModule,
    CertificationsModule,
    ComparativosModule,
    PartesDiariosModule,
    LaboralModule,
    CostControlModule,
    ExportsModule,
    PurchaseOrdersModule,
    DeliveryNotesModule,
    TreasuryModule,
    ContabilidadModule,
    CarteraModule,
    ComprasModule,
    TalonesModule,
    BancaModule,
    FacturacionB2bModule,
    AplicacionCobrosModule,
    EamModule,
    GrcModule,
    ProjectSystemModule,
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
    OcrModule,
    ComplianceModule,
    BudgetsModule,
    DashboardModule,
    UsersModule,
    CopilotoModule,
    ProveedoresModule,
    SubcontratasModule,
    PermisosModule,
    ContratosObraModule,
    ActasRecepcionModule,
    IncidenciasPRLModule,
    EquiposModule,
    TrabajadoresModule,
    EsgModule,
    FleetIotModule,
    ChangeOrdersModule,
    ESignatureModule,
    BimModule,
    ContractAiModule,
    InvestorsModule,
    RealEstateModule,
    OfflineFieldModule,
    AlertsModule,
    BankReconciliationModule,
    SearchModule,
    InformesModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
