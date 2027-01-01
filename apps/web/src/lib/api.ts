import {
  alertasCobroDtoSchema,
  ejecutarReclamacionesSchema,
  fechaRiesgoQuerySchema,
  limiteRiesgoDtoSchema,
  limiteRiesgoSchema,
  limitesRiesgoDtoSchema,
  previsionCobrosDtoSchema,
  previsionCobrosQuerySchema,
  rechazarLimiteSchema,
  reclamacionEjecutadaDtoSchema,
  reclamacionesDtoSchema,
  riesgoClienteDtoSchema,
  riesgoClienteQuerySchema,
  riesgosClientesDtoSchema,
  seguroCreditoDtoSchema,
  seguroCreditoSchema,
  segurosCreditoDtoSchema,
  hoyMadrid,
} from '@erp/shared';
import {
  costeEquipoDtoSchema,
  costeEquipoQuerySchema,
  estudioCancelacionSchema,
  estudioCompraSchema,
  estudioLeasingDtoSchema,
  estudiosLeasingDtoSchema,
  estudiosLeasingQuerySchema,
  fechaOpcionalQuerySchema,
  leasingDetalleDtoSchema,
  leasingDtoSchema,
  leasingSchema,
  leasingsDtoSchema,
  previsionEquipoDtoSchema,
  rechazarEstudioSchema,
  resumenLeasingDtoSchema,
  segurosFlotaDtoSchema,
  vincularSeguroSchema,
  vinculoSeguroDtoSchema,
} from '@erp/shared';
import {
  deterioroSchema,
  deteriorosQuerySchema,
  dudosoCobroQuerySchema,
  retencionesObraQuerySchema,
  trimestreQuerySchema,
  rechazarDeterioroSchema,
  revertirDeterioroSchema,
  bajaDeterioroSchema,
  gestionCobroSchema,
  previsionRetencionSchema,
  revisionActivosSchema,
  deterioroDtoSchema,
  deteriorosDtoSchema,
  deterioroDetalleDtoSchema,
  dudosoCobroDtoSchema,
  retencionesObraDtoSchema,
  revisionActivosDtoSchema,
  firmaActivosDtoSchema,
  gestionCobroDtoSchema,
  previsionRetencionDtoSchema,
} from '@erp/shared';
import {
  indicadoresPersonalDtoSchema,
  nominaDetalleDtoSchema,
  nominaDtoSchema,
  nominasDtoSchema,
  plantillaMesDtoSchema,
  type NominaInput,
  type NominasQuery,
} from '@erp/shared';
import {
  comparativaPlanDtoSchema,
  fuentesPlanDtoSchema,
  planCalculadoDtoSchema,
  planDetalleDtoSchema,
  planFinancieroDtoSchema,
  planesFinancierosDtoSchema,
  reestimacionPlanDtoSchema,
  simulacionPlanDtoSchema,
  type EscenarioPlanInput,
  type PlanFinancieroInput,
  type PlanesFinancierosQuery,
  type ReestimarPlanInput,
  type SimularPlanInput,
} from '@erp/shared';
import {
  adjudicacionDtoSchema,
  competidorDtoSchema,
  indicadoresComercialDtoSchema,
  licitacionDtoSchema,
  licitacionesDtoSchema,
  ofertaDtoSchema,
  oportunidadDetalleDtoSchema,
  oportunidadDtoSchema,
  oportunidadesDtoSchema,
  parametrosComercialDtoSchema,
  parametrosGuardadosDtoSchema,
  type AdjudicarOfertaInput,
  type CompetidorInput,
  type ImportarBc3OfertaInput,
  type IndicadoresComercialQuery,
  type LicitacionInput,
  type OfertaInput,
  type OportunidadInput,
  type OportunidadesQuery,
  type PerderOportunidadInput,
} from '@erp/shared';
import {
  clasificacionDtoSchema,
  clasificacionesDtoSchema,
  formulaRevisionDtoSchema,
  garantiasContratoDtoSchema,
  importacionIndicesDtoSchema,
  indicesOficialesDtoSchema,
  reclamacionDemoraDtoSchema,
  reclamacionesDemoraDtoSchema,
  requisitoClasificacionDtoSchema,
  revisionContratoDtoSchema,
  revisionPreciosDtoSchema,
  type CalcularRevisionInput,
  type ClasificacionInput,
  type FacturarRevisionInput,
  type FormulaRevisionInput,
  type ImportarIndicesInput,
  type IndicesQuery,
  type ReclamacionDemoraInput,
  type RequisitoClasificacionQuery,
} from '@erp/shared';
import {
  DOCUMENT_MAX_SIZE_MB,
  ajusteFiscalDtoSchema,
  contratoSocioDtoSchema,
  cuadreVinculadasDtoSchema,
  cuentaVinculadaDtoSchema,
  expedienteValorDtoSchema,
  expedientesValorDtoSchema,
  interesVinculadoDtoSchema,
  interesesVinculadosDtoSchema,
  libroContratosDtoSchema,
  limiteVinculadasDtoSchema,
  limitesVinculadasDtoSchema,
  operacionVinculadaDtoSchema,
  operacionesVinculadasDtoSchema,
  parteVinculadaDtoSchema,
  partesVinculadasDtoSchema,
  carteraObrasDtoSchema,
  acuerdoMarcoConRappelDtoSchema,
  acuerdoMarcoDtoSchema,
  alertasComprasDtoSchema,
  bancoPreciosDtoSchema,
  evaluacionProveedorDtoSchema,
  excepcionCompraDtoSchema,
  indicadoresComprasDtoSchema,
  indicePrecioDtoSchema,
  precioBancoDtoSchema,
  sincronizacionBancoDtoSchema,
  cierreObraDtoSchema,
  cierreOPropuestaObraDtoSchema,
  comentarioComiteDtoSchema,
  comiteObrasDtoSchema,
  congelacionComiteDtoSchema,
  economiaObraDtoSchema,
  evaluacionRiesgosObraDtoSchema,
  perfilEconomicoObraDtoSchema,
  rentabilidadObrasDtoSchema,
  riesgoObraDtoSchema,
  resumenVinculadasDtoSchema,
  type CerrarParteVinculadaInput,
  type ClasificarOperacionVinculadaInput,
  type CrearContratoSocioInput,
  type CrearExpedienteValorInput,
  type CrearOperacionVinculadaInput,
  type CrearParteVinculadaInput,
  type PerfilEconomicoObraInput,
  type RiesgosObraQuery,
  type AcuerdoMarcoInput,
  type AcuerdosMarcoQuery,
  type BancoPreciosQuery,
  type DecidirExcepcionInput,
  type EvaluacionProveedorInput,
  type ExcepcionCompraInput,
  type ExcepcionesCompraQuery,
  type IndicePrecioInput,
  type PrecioManualInput,
  type DecidirContratoSocioInput,
  type DecidirExpedienteValorInput,
  type DecidirInteresesInput,
  type FijarLimiteVinculadasInput,
  type MarcarCuentaVinculadaInput,
  type OperacionesVinculadasQuery,
  type ProponerInteresesInput,
  accesoAuditorDtoSchema,
  accesosAuditorDtoSchema,
  ajusteAuditoriaDtoSchema,
  ajustesAuditoriaDtoSchema,
  confirmacionSaldoDtoSchema,
  confirmacionesSaldoDtoSchema,
  cuentaAnualDtoSchema,
  cuentasFormuladasDtoSchema,
  depositoCuentasDtoSchema,
  ejerciciosAuditorDtoSchema,
  entregaAuditoriaDtoSchema,
  muestraAuditoriaDtoSchema,
  notaEditadaDtoSchema,
  solicitudAuditoriaDtoSchema,
  solicitudesAuditoriaDtoSchema,
  transicionLibroDtoSchema,
  type AbrirCuentasInput,
  type AprobarCuentasInput,
  type AvanzarConfirmacionInput,
  type CodigoNota,
  type CrearAccesoAuditorInput,
  type CrearAjusteAuditoriaInput,
  type CrearConfirmacionInput,
  type CrearSolicitudAuditoriaInput,
  type DecidirAjusteAuditoriaInput,
  type DepositarCuentasInput,
  type EntregarSolicitudInput,
  type FormularCuentasInput,
  type Motivo64Input,
  type MuestraAuditoriaQuery,
  type ResolverSolicitudInput,
  type SignatureRequestCreateInput,
  type SignatureRequestDto,
  alertasCumplimientoDtoSchema,
  calendarioGeneradoDtoSchema,
  calendarioSocietarioDtoSchema,
  catalogoUmbralesDtoSchema,
  evaluacionUmbralesDtoSchema,
  evaluacionesUmbralesDtoSchema,
  obligacionDtoSchema,
  responsablesCumplimientoDtoSchema,
  situacionUmbralesDtoSchema,
  umbralLegalDtoSchema,
  type CodigoUmbral,
  type DecidirEvaluacionInput,
  type EditarObligacionInput,
  type EvaluacionUmbralesInput,
  type EvidenciaObligacionInput,
  type GenerarCalendarioInput,
  type UmbralLegalInput,
  ajustesFiscalesDtoSchema,
  conciliacionSociedadesDtoSchema,
  estadoSociedadesDtoSchema,
  modelo200DtoSchema,
  modeloSociedadesDtoSchema,
  pagosFraccionadosDtoSchema,
  parametrosSociedadesDtoSchema,
  saldoFiscalDtoSchema,
  saldosFiscalesDtoSchema,
  simulacionSociedadesDtoSchema,
  type AjusteFiscalInput,
  type Cerrar200Input,
  type DecidirAjusteFiscalInput,
  type ParametrosSociedadesInput,
  type PeriodoFraccionado,
  type SaldoFiscalInput,
  type SimuladorSociedadesInput,
} from '@erp/shared';
import {
  balanceDtoSchema,
  comparativaYoYDtoSchema,
  comparativaYoYQuerySchema,
  flujosDtoSchema,
  patrimonioDtoSchema,
  sensibilidadDtoSchema,
  type InformeAFechaQuery,
  type InformePeriodoQuery,
  type ComparativaYoYQuery,
  confirmarImportacionSchema,
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  mapeoCuentaSchema,
  periodo629Schema,
  plantillaPgc53Schema,
  type ConciliacionImportacionDto,
  type CuentaAtributos53Input,
  type CuentaPgcDto,
  type Desglose629Dto,
  type DetalleImportacionDto,
  type ImportacionHistoricaInput,
  type MapeoCuentaDto,
  type MapeoCuentaInput,
  type PlantillaPgc53,
  type PrevisualizacionImportacionDto,
  type ResumenImportacionDto,
  type VersionCuentaPgcDto,
} from '@erp/shared';
import type {
  CorrelatividadDto,
  IntegridadLibroDto,
  LibroOficialDto,
  LibroOficialEstadoInput,
  LibroOficialGenerarInput,
  SaldoMensualDto,
  VerificacionSaldosDto,
} from '@erp/shared';
import type {
  AbcRunDto,
  AbcSimularInput,
  ConciliacionCoPaDto,
  CuboCoPaDto,
  CuboCoPaQuery,
  AlertaDesviacionDto,
  CierreCopaDto,
  ComplementariaCreateInput,
  ComplementariaDto,
  CopaDto,
  DesgloseCapitulosDto,
  PropuestaComplementariaDto,
  PropuestaRevaloracionDto,
  DevengoInteresesDto,
  PrevisionInteresesDto,
  PropuestaDevengoInteresesDto,
  RevaloracionDto,
  TipoCierreDto,
  TipoCierreUpsertInput,
  ControlObraDto,
  EvaluacionControlObraDto,
  FotoControlObraDto,
  ModificacionPresupuestoCreateInput,
  ModificacionPresupuestoDto,
  UmbralesObraDto,
  UmbralesObraInput,
} from '@erp/shared';
import {
  expedienteEdtSubcontrataSchema,
  cotejoRecepcionesDtoSchema,
  recepcionObraDtoSchema,
  type RecepcionObraInput,
  conciliacionNorma43DtoSchema,
  extractoNorma43DtoSchema,
  previsionTesoreriaObraDtoSchema,
  remesaObraDtoSchema,
  type ImportarNorma43Input,
  type RemesaObraCreateInput,
  type AsignarEdtSubcontrataInput,
  type AvanceEdtSubcontrataDto,
  type ExpedienteEdtSubcontrataDto,
  facturaB2bDtoSchema,
  cobroRecibidoDtoSchema,
  bloqueoPagoDtoSchema,
  propuestaPagoDtoSchema,
  bloqueoCumplimientoDtoSchema,
  evaluacionCumplimientoPagoDtoSchema,
  sincronizacionCumplimientoDtoSchema,
  type BloqueoCumplimientoDto,
  type BloqueoPagoCreateInput,
  type EstadoPropuestaPago,
  type PropuestaPagoCreateInput,
  propuestaAplicacionDtoSchema,
  type CobroRecibidoCreateInput,
  type EstadoCobroRecibido,
  serieFacturacionDtoSchema,
  transporteDtoSchema,
  type FacturaB2bCreateInput,
  type FacturaB2bRectificarInput,
  type SerieFacturacionCreateInput,
  type TransporteCreateInput,
} from '@erp/shared';
import type {
  AnularMovimientoPolizaInput,
  ConciliacionAutomaticaInput,
  ImportacionCamtIsoDto,
  ImportarCamtIsoInput,
  InteresesPolizaDto,
  MarcaImpresionTalonesDto,
  MarcarImpresionTalonesInput,
  MovimientoPolizaDto,
  MovimientoPolizaInput,
  PosicionDivisasDto,
  ReglaConciliacionCreateInput,
  ReglaConciliacionDto,
  ReglaConciliacionUpdateInput,
  ResultadoConciliacionAutomaticaDto,
} from '@erp/shared';
import type {
  ConflictoSod,
  DelegacionCreateInput,
  DelegacionDto,
  ModoSod,
  PoliticaSodDto,
  ReasignarPasoInput,
} from '@erp/shared';
import type {
  CosteOperativoCreateInput,
  CosteOperativoDto,
  DevolucionRepuestosInput,
  EvaluacionPreventivoDto,
  EvaluarPreventivoInput,
  IotAlertaDto,
  LiberarReservaInput,
  ReservaRepuestosInput,
  TelemetriaLecturaDto,
} from '@erp/shared';
import type {
  AsignacionCreateInput,
  AsignacionDto,
  EquipoEamDto,
  ExplotacionDto,
  FichaEquipoInput,
  LecturaContadorDto,
  LecturaContadorInput,
  OrdenAccionInput,
  ConsumoRepuestosInput,
  IngestaTelemetriaInput,
  IngestaTelemetriaDto,
  RegistroTelemetriaDto,
  TarifaSugeridaDto,
  AplicarTarifaInput,
  OrdenCreateInput,
  OrdenTrabajoDto,
  PlanCreateInput,
  PlanMantenimientoDto,
  PlanUpdateInput,
} from '@erp/shared';
import type {
  ConciliacionInput,
  DesconciliacionInput,
  LiquidezDto,
  RemesaCreateInput,
  RemesaDto,
  SugerenciasMovimientoDto,
} from '@erp/shared';
import {
  cicloCajaDtoSchema,
  morosidadDtoSchema,
  ofertaProntoPagoDtoSchema,
  periodosMediosDtoSchema,
  ratiosLiquidezDtoSchema,
  alertasFiscalesDtoSchema,
  calendarioFiscalDtoSchema,
  conciliacionFiscalDtoSchema,
  declaracionCongeladaDtoSchema,
  declaracionFiscalDtoSchema,
  estadoSiiDtoSchema,
  facturaFiscalDtoSchema,
  leerCongelada,
  librosIvaDtoSchema,
  modeloFiscalDtoSchema,
  regimenFiscalDtoSchema,
  retencionesIrpfDtoSchema,
  retencionIrpfDtoSchema,
  type DatosFiscalesFacturaInput,
  type LibroIvaQuery,
  type ModeloFiscal,
  type RegimenFiscalInput,
  type RetencionIrpfInput,
  ajusteEbitdaDtoSchema,
  ajustesEbitdaDtoSchema,
  alertasCierreDtoSchema,
  devengosMesDtoSchema,
  documentoDevengoDtoSchema,
  ebitdaDtoSchema,
  metricasCierreDtoSchema,
  parametrosDevengoDtoSchema,
  polizaSeguroDtoSchema,
  preparacionDevengosDtoSchema,
  umbralDtoSchema,
  type AjusteEbitdaInput,
  type AjustesEbitdaQuery,
  type DecisionAjusteEbitdaInput,
  type DecisionDevengoInput,
  type ParametrosDevengoInput,
  type Periodo56Query,
  type PolizaSeguroInput,
  simulacionProntoPagoDtoSchema,
  type CicloCajaQuery,
  type DecisionOfertaInput,
  type MorosidadQuery,
  type OfertaProntoPagoInput,
  type OfertasProntoPagoQuery,
  type RatiosLiquidezQuery,
  type SimulacionProntoPagoInput,
} from '@erp/shared';
import {
  ApiError,
  errorDeRespuesta,
  idempotencyKey,
  ifMatch,
  nuevoUuid,
} from './api-error';
import { crearClavesPendientes, EVENTO_REPETIDA } from './claves-pendientes';
import type { ExportRecurso, PaginaDto } from '@erp/shared';
import {
  versionLineaBaseSchema,
  type CurvaSDto,
  type LineaBaseDto,
  type ResumenLineaBaseDto,
} from '@erp/shared';
import type {
  AsignacionObraCreateInput,
  AsignacionObraDto,
  AsignacionObraFinalizarInput,
  CaeHabilitacionCreateInput,
  CaeHabilitacionDto,
  CaeHabilitacionUpdateInput,
  EstadoPrlCaeObraDto,
  RequisitoPrlCreateInput,
  RequisitoPrlDto,
  RequisitoPrlUpdateInput,
  ResultadoControlPrlCae,
  ActividadLaboralCertDto,
  AlertaPrlCaeDto,
  ConfigPrlCaeUpdateInput,
  ConfiguracionPrlCaeDto,
  ImputacionLaboralObraDto,
} from '@erp/shared';
import type {
  AsientoCreateInput,
  AsientoDto,
  CuentaContableDto,
  LibroMayorDto,
  PeriodoContableDto,
  ResultadoInterfazDto,
  SumasSaldosDto,
  ActivoBajaInput,
  ActivoCreateInput,
  ActivoDetalleDto,
  ActivoDto,
  AlmacenCreateInput,
  AlmacenDto,
  AlmacenUpdateInput,
  ArticuloCreateInput,
  ArticuloDto,
  ConsumoObraDto,
  SolicitudMaterialCreateInput,
  SolicitudMaterialDto,
  PropuestaWipDto,
  ResultadoCierreWipDto,
  WipDto,
  PropuestaProvisionPerdidasDto,
  ProvisionPerdidasDto,
  AvalCreateInput,
  AvalDetalleDto,
  AvalDto,
  AvalEjecutarInput,
  AvalLiberarInput,
  AvalProrrogaInput,
  AvalComisionInput,
  ResumenAvalesDto,
  ResultadoAvisosAvalesDto,
  LineaAvalDto,
  LineaAvalCreateInput,
  LineaAvalUpdateInput,
  CierreEjercicioDto,
  PropuestaCierreEjercicioDto,
  EstimacionCierreObraDto,
  EstimacionCierreSetInput,
  CuentasAnualesDto,
  PropuestaAplicacionResultadoDto,
  AplicacionResultadoDto,
  AplicacionResultadoInput,
  DevengoAvalDto,
  ResultadoDevengoAvalesDto,
  ResultadoDevengoAutomaticoDto,
  EjecucionDevengoDto,
  LoteDevengoDto,
  AnticipoAplicarInput,
  AnticipoCreateInput,
  AnticipoDto,
  AntiguedadDto,
  CompensacionCreateInput,
  CompensacionDto,
  ConciliacionCarteraDto,
  ConciliacionDocumentosDto,
  RetencionesCarteraDto,
  LoteDto,
  PartidasCarteraDto,
  TipoCartera,
  TrazaLoteDto,
  AdjudicarPeticionInput,
  ConvertirEnPedidoInput,
  AnulacionRecepcionInput,
  HojaServicioCreateInput,
  HojaServicioDto,
  ConvertirEnPeticionInput,
  CuadreFacturaDto,
  FacturaPedidoCreateInput,
  OfertaRegistrarInput,
  PedidoCompraDetalleDto,
  PeticionOfertaDto,
  RecepcionCreateInput,
  SolicitudCompraCreateInput,
  SolicitudCompraDto,
  LiberacionRetencionDto,
  LiberacionRetencionInput,
  PropuestaLiberacionDto,
  ModificadoSubcontrataDto,
  ModificadoSubcontrataInput,
  RetencionesProyectoDto,
  TalonAccionInput,
  TalonCreateInput,
  TalonDto,
  TalonarioCreateInput,
  TalonarioDto,
  SoporteTalonesDto,
  ImportarCamtInput,
  ImportacionCamtDto,
  EstadoRemesaInput,
  ResultadoEstadoRemesaDto,
  InformeEstadoRemesaDto,
  LineaCreditoDto,
  LineaCreditoCreateInput,
  LineaCreditoUpdateInput,
  ConfiguracionLiquidezDto,
  ConfiguracionLiquidezInput,
  ConciliacionCierreDto,
  ResultadoCierreProvisionPerdidasDto,
  AjusteConsolidacionCreateInput,
  AjusteConsolidacionDto,
  CierreConsolidacionDto,
  EstadosConsolidadosDto,
  AplicacionEliminacionesDto,
  CasacionIntragrupoDto,
  DeterioroFondoComercioCreateInput,
  DeterioroFondoComercioDto,
  EliminacionIntragrupoDto,
  EstadosNofcacDto,
  EstadosNofcacCompletosDto,
  CasacionSaldosDto,
  AplicacionAjustesTransitoDto,
  AjusteTransitoDto,
  PuestaEquivalenciaGrupoDto,
  FondoComercioGrupoDto,
  GrupoDto,
  MiembroCreateInput,
  MiembroUpdateInput,
  ParticipacionesGrupoDto,
  PermisoConsolidacionDto,
  SociedadAccesibleDto,
  SociedadCreateInput,
  SociedadDto,
  SociedadUpdateInput,
  TesoreriaGrupoDto,
  TipoCambioCreateInput,
  TipoCambioDto,
  CentroCosteCreateInput,
  CentroCosteDto,
  CentroCosteUpdateInput,
  CicloRepartoCreateInput,
  CicloRepartoDto,
  PresupuestoCentroCreateInput,
  PresupuestoCentroDto,
  PresupuestoCentrosRealDto,
  PresupuestoClaseCreateInput,
  PresupuestoClaseDto,
  PresupuestoClasesRealDto,
  ReimputacionMultiCentroDto,
  ReimputarCentrosFacturaInput,
  SegmentosCicloInput,
  CosteCompletoObraDto,
  EjecucionRepartoDto,
  EscenarioDto,
  EscenarioUpdateInput,
  FotoPrevisionDto,
  PrevisionDto,
  SaldoCentroDto,
  SimulacionRepartoDto,
  CockpitCierreDto,
  PeriodificacionDto,
  PropuestaPeriodificacionDto,
  ReaperturaPeriodoDto,
  FirmaTareaCierreInput,
  ModoCierreTecnico,
  PoliticaCierreDto,
  ResumenCierreEjercicioDto,
  EstadoAprobacionDto,
  OperacionAprobacion,
  ReglaAprobacionCreateInput,
  ReglaAprobacionDto,
  ReglaAprobacionUpdateInput,
  SolicitudAprobacionDto,
  ControlPresupuestarioDto,
  ControlPresupuestarioUpdateInput,
  CuadroMargenesDto,
  MargenesObraDto,
  ConsumoObraInput,
  DevolucionObraInput,
  EntradaStockInput,
  ExistenciaDto,
  MovimientoStockDto,
  RegularizacionStockInput,
  ResultadoAmortizacionDto,
  ResumenAlmacenDto,
  TraspasoStockInput,
} from '@erp/shared';
import type {
  CertSubcontrataCreateInput,
  FacturarCertificacionMedidaInput,
  AcopioSubcontrataDto,
  AcopioSubcontrataInput,
  ExpedienteSubcontrataDto,
  MedicionSubcontrataInput,
  OrigenMedicionDto,
  CertSubcontrataDto,
  CertSubcontrataUpdateInput,
  ContratoSubcontrataResumenDto,
  ContratosSubcontrataQuery,
  DevolucionGarantiaCreateInput,
  RetencionGarantiaDto,
} from '@erp/shared';
import type {
  AuditIntegrityReportDto,
  AuditLogDto,
  AuditQuery,
  ComplianceAlertDto,
} from '@erp/shared';
import type {
  BimElementLinkDto,
  BimElementLinkUpsertInput,
  BimModelDto,
} from '@erp/shared';
import type { ContractAuditDto, ContractAuditRequestInput } from '@erp/shared';
import type {
  BankAccountCreateInput,
  BankAccountDto,
  BankAccountUpdateInput,
  CrossedMaturitiesReportDto,
  IlliquidityProjectionDto,
  SetPaymentInstrumentInput,
} from '@erp/shared';
import type {
  PostventaIncidentCreateInput,
  PostventaIncidentDto,
  PostventaIncidentUpdateStatusInput,
  RealEstateKeyHandoverCreateInput,
  RealEstateKeyHandoverDto,
  RealEstatePaymentMilestoneCreateInput,
  RealEstatePaymentMilestoneDto,
  RealEstateReservationCancelInput,
  RealEstateReservationContractInput,
  RealEstateReservationCreateInput,
  RealEstateReservationDeedInput,
  RealEstateReservationDto,
  RealEstateUnitCreateInput,
  RealEstateUnitDto,
  RealEstateUnitUpdateInput,
} from '@erp/shared';
import type {
  EsgFactorCreateInput,
  EsgFactorDto,
  EsgInformeDto,
  EsgRegistroCreateInput,
  EsgRegistroEmisionDto,
  RcdInformeDto,
  RcdValeCreateInput,
  RcdValeDto,
} from '@erp/shared';
import type {
  FichajeCreateInput,
  FichajeDto,
  PrlChecklistCreateInput,
  PrlChecklistDto,
} from '@erp/shared';
import type {
  ChangeOrderCreateInput,
  ChangeOrderDto,
  ChangeOrderEnviarInput,
  ChangeOrderResolverInput,
  ChangeOrderUpdateInput,
} from '@erp/shared';
import type {
  DistributeDividendInput,
  DistributeDividendResultDto,
  InvestmentAccountCreateInput,
  InvestmentAccountDto,
  InvestmentAccountReportDto,
  InvestmentAccountUpdateInput,
  InvestmentCashflowCreateInput,
  InvestmentCashflowDto,
  InvestorCreateInput,
  InvestorDto,
  InvestorUpdateInput,
  ParticipationCreateInput,
  ParticipationDto,
  ParticipationUpdateInput,
} from '@erp/shared';
import type {
  AlertRuleDto,
  AlertRuleType,
  AlertRuleUpdateInput,
  NotificationDto,
  NotificationsRunSummaryDto,
} from '@erp/shared';
import type {
  BankImportSummaryDto,
  BankStatementFormat,
  BankTransactionDto,
  MatchCandidate,
} from '@erp/shared';
import type { SearchResultDto } from '@erp/shared';
import type {
  ActaRecepcionCreateInput,
  ActaRecepcionDto,
  ActaRecepcionRepasoDto,
  ActaRecepcionTipo,
  ActaRecepcionUpdateInput,
  ContratoObraAnexoCreateInput,
  ContratoObraAnexoDto,
  ContratoObraCreateInput,
  ContratoObraDto,
  ContratoObraEstadoFirma,
  ContratoObraUpdateInput,
  IncidenciaPRLCreateInput,
  IncidenciaPRLDto,
  IncidenciaPRLEstado,
  IncidenciaPRLUpdateInput,
  PermisoAlertItem,
  PermisoCreateInput,
  PermisoPublicoDto,
  PermisoStatus,
  PermisoUpdateInput,
  RepasoCreateInput,
  RepasoUpdateInput,
} from '@erp/shared';
import type {
  Bc3ImportResultDto,
  BudgetCreateInput,
  BudgetDetailDto,
  BudgetDto,
  BudgetDuplicateInput,
  BudgetItemCreateInput,
  BudgetItemDto,
  BudgetItemUpdateInput,
  BudgetUpdateInput,
  AuthTokensDto,
  CashflowGrouping,
  CashflowReportDto,
  CategoryDto,
  CertificationCreateInput,
  ComplianceDocCreateInput,
  ComplianceDocDto,
  ComplianceDocUpdateInput,
  ComplianceSummaryDto,
  ComplianceWaiverDto,
  ComplianceWaiverInput,
  CertificationDto,
  CertificationInvoiceInput,
  CertificationRectifyInput,
  CertificationLineDto,
  CertificationLineCreateInput,
  ComparativoAdjudicarInput,
  ComparativoCreateInput,
  ComparativoDto,
  ComparativoMatrizDto,
  ComparativoOfertaCreateInput,
  ComparativoOfertaDto,
  ComparativoOfertaUpdateInput,
  ComparativoUpdateInput,
  SavingsOpportunityDto,
  ContactCreateInput,
  ContactDto,
  ContactUpdateInput,
  CostControlDto,
  ObraEconomicsDto,
  DeliveryNoteCreateInput,
  DeliveryNoteDto,
  DeliveryNoteStatus,
  DeliveryNoteReturnInput,
  DeliveryNoteUpdateInput,
  DeviationReportDto,
  DocumentDto,
  DocumentUpdateInput,
  EquipoCreateInput,
  EquipoDto,
  EquipoUpdateInput,
  ExtractionValidateInput,
  InvoiceCreateInput,
  InvoiceRectifyInput,
  InvoiceDto,
  InvoiceUpdateInput,
  LoginInput,
  MantenimientoCreateInput,
  MantenimientoEquipoDto,
  MilestoneDetailDto,
  MilestoneDto,
  SettlementCreateInput,
  ParteMaquinariaCreateInput,
  ParteMaquinariaDto,
  ParteMaquinariaUpdateInput,
  PartePersonalCreateInput,
  PartePersonalDto,
  PartePersonalUpdateInput,
  PhaseCreateInput,
  PhaseDto,
  PhaseUpdateInput,
  ProjectCreateInput,
  ProjectDto,
  ProjectUpdateInput,
  PurchaseOrderCreateInput,
  PurchaseOrderDto,
  PurchaseOrderStatus,
  PurchaseOrderUpdateInput,
  RegisterInput,
  TraceabilityReportDto,
  TrabajadorCreateInput,
  TrabajadorDto,
  TrabajadorUpdateInput,
  UserCreateInput,
  UserDto,
  ValidationItemDto,
  ValidationResultDto,
} from '@erp/shared';
import type {
  EFacturaAcuseInput,
  EFacturaAnularInput,
  EFacturaDto,
  EFacturaEnvioInput,
  EFacturasQuery,
  EjecucionLiquidacionAutoDto,
  RegistroFiscalCreateInput,
  RegistroFiscalDto,
  RegistroFiscalRespuestaInput,
  RegistrosFiscalesQuery,
  ReglaLiquidacionAutoCreateInput,
  ReglaLiquidacionAutoDto,
  ReglaLiquidacionAutoUpdateInput,
  SimulacionLiquidacionAutoDto,
  ValidacionEFacturaDto,
  VerificacionCadenaFiscalDto,
} from '@erp/shared';
import type {
  CuadroEjecutivoDto,
  CuadroEjecutivoQuery,
  EscenarioWhatIfCreateInput,
  EscenarioWhatIfDto,
  EscenarioWhatIfUpdateInput,
  EvmObraDto,
  VerificacionWhatIfDto,
} from '@erp/shared';

import {
  avisosDeCabecera,
  bloqueoDeError,
  publicarAvisosPlan,
} from './plan-costes';
import type {
  ComparacionPlanesDto,
  ControlPreventivoPlanDto,
  ControlPreventivoPlanInput,
  PlanCosteCreateInput,
  PlanCosteDto,
  PlanCosteLineasInput,
  PlanCosteListQuery,
  ReglaControlPlanCreateInput,
  ReglaControlPlanDto,
  ReglaControlPlanUpdateInput,
  SeguimientoPlanCosteDto,
} from '@erp/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

const ACCESS_KEY = 'erp.accessToken';
const REFRESH_KEY = 'erp.refreshToken';
const USER_KEY = 'erp.user';

export type StoredSession = {
  accessToken: string;
  refreshToken: string;
  user: UserDto;
};

export function readStoredSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const accessToken = localStorage.getItem(ACCESS_KEY);
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (!accessToken || !refreshToken || !rawUser) return null;
    return {
      accessToken,
      refreshToken,
      user: JSON.parse(rawUser) as UserDto,
    };
  } catch {
    return null;
  }
}

export function writeStoredSession(tokens: AuthTokensDto): void {
  localStorage.setItem(ACCESS_KEY, tokens.accessToken);
  localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
  localStorage.setItem(USER_KEY, JSON.stringify(tokens.user));
}

export function clearStoredSession(): void {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(USER_KEY);
}

/** Query string de un listado: omite vacíos, conserva `0` y `false`. */
function filtrosAQuery(
  filtros: Record<string, string | number | boolean | null | undefined>,
): string {
  const params = new URLSearchParams();
  for (const k of Object.keys(filtros).sort()) {
    const v = filtros[k];
    if (v === '' || v === null || v === undefined) continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export { ApiError };

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  const session = readStoredSession();
  if (!session?.refreshToken) return false;
  try {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    if (!res.ok) {
      clearStoredSession();
      return false;
    }
    const tokens = (await res.json()) as AuthTokensDto;
    writeStoredSession(tokens);
    return true;
  } catch {
    clearStoredSession();
    return false;
  }
}

const clavesPendientes = crearClavesPendientes();

/**
 * Las escrituras con `Idempotency-Key` que repiten un intento sin éxito
 * confirmado llevan la clave de aquel, no la que traiga la pantalla.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const cabeceras = init?.headers as Record<string, string> | undefined;
  const clave = cabeceras?.['Idempotency-Key'];
  if (!clave) return enviar<T>(path, init);
  const intento = clavesPendientes.iniciar(
    {
      usuario: readStoredSession()?.user.id,
      metodo: init?.method ?? 'GET',
      ruta: path,
      version: cabeceras?.['If-Match'],
      cuerpo: init?.body,
    },
    clave,
  );
  try {
    const respuesta = await enviar<T>(path, {
      ...init,
      headers: { ...cabeceras, ...idempotencyKey(intento.clave) },
    });
    intento.completar();
    if (intento.repetida && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(EVENTO_REPETIDA));
    }
    return respuesta;
  } catch (error) {
    intento.fallar(error);
    throw error;
  }
}

async function enviar<T>(
  path: string,
  init?: RequestInit,
  retried = false,
): Promise<T> {
  const isFormData =
    typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const session = readStoredSession();
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    // Una por petición; el servidor la devuelve y queda en audit_log.
    'X-Request-Id': nuevoUuid(),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (session?.accessToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${session.accessToken}`;
  }

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    refreshInFlight ??= tryRefresh().finally(() => {
      refreshInFlight = null;
    });
    const ok = await refreshInFlight;
    if (ok) return enviar<T>(path, init, true);
  }

  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    const err = errorDeRespuesta(
      res.status,
      body,
      undefined,
      res.headers.get('X-Request-Id') ?? headers['X-Request-Id'],
    );
    // Opción 4 · Fase 41: bloqueo del plan de costes → aviso emergente.
    const bloqueo = bloqueoDeError(err.code, err.message);
    if (bloqueo) publicarAvisosPlan([bloqueo]);
    if (res.status === 413) {
      throw new ApiError(
        `El archivo supera el máximo de ${DOCUMENT_MAX_SIZE_MB} MB`,
        res.status,
        err.fieldErrors,
        err.code,
        err.versionActual,
        err.correlationId,
      );
    }
    throw err;
  }
  // Opción 4 · Fase 41: avisos del control preventivo (X-Budget-Warning).
  publicarAvisosPlan(avisosDeCabecera(res.headers.get('X-Budget-Warning')));
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const authApi = {
  login: (input: LoginInput) =>
    request<AuthTokensDto>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  register: (input: RegisterInput) =>
    request<AuthTokensDto>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  refresh: (refreshToken: string) =>
    request<AuthTokensDto>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),
  logout: (refreshToken: string) =>
    request<void>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),
  me: () => request<UserDto>('/auth/me'),
};

const rutaLineasBase = (obraId: string) => `/projects/${obraId}/lineas-base`;

export const planificacionApi = {
  listar: (obraId: string) =>
    request<ResumenLineaBaseDto[]>(rutaLineasBase(obraId)),
  generar: (obraId: string, clave: string) =>
    request<LineaBaseDto>(rutaLineasBase(obraId), {
      method: 'POST',
      headers: idempotencyKey(clave),
    }),
  aprobar: (obraId: string, id: string, version: number, clave: string) =>
    request<LineaBaseDto>(`${rutaLineasBase(obraId)}/${id}/aprobar`, {
      method: 'POST',
      headers: {
        ...(versionLineaBaseSchema.safeParse(version).success
          ? ifMatch(version)
          : {}),
        ...idempotencyKey(clave),
      },
    }),
  curvaS: (obraId: string, id: string) =>
    request<CurvaSDto>(`${rutaLineasBase(obraId)}/${id}/curva-s`),
};

export const projectsApi = {
  list: (search: string, status: string) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    const qs = params.toString();
    return request<ProjectDto[]>(`/projects${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<ProjectDto>(`/projects/${id}`),
  create: (input: ProjectCreateInput) =>
    request<ProjectDto>('/projects', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: ProjectUpdateInput, version: number) =>
    request<ProjectDto>(`/projects/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  remove: (id: string, version: number) =>
    request<void>(`/projects/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const contactsApi = {
  list: (search: string, kind: string) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (kind) params.set('kind', kind);
    const qs = params.toString();
    return request<ContactDto[]>(`/contacts${qs ? `?${qs}` : ''}`);
  },
  create: (input: ContactCreateInput) =>
    request<ContactDto>('/contacts', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: ContactUpdateInput, version: number) =>
    request<ContactDto>(`/contacts/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  remove: (id: string, version: number) =>
    request<void>(`/contacts/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const categoriesApi = {
  list: () => request<CategoryDto[]>('/categories'),
};

export const documentsApi = {
  list: (search: string, status: string, docType: string) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    if (docType) params.set('docType', docType);
    const qs = params.toString();
    return request<DocumentDto[]>(`/documents${qs ? `?${qs}` : ''}`);
  },
  upload: (file: File, meta?: { projectId?: string; docType?: string }) => {
    const form = new FormData();
    form.append('file', file);
    if (meta?.projectId) form.append('projectId', meta.projectId);
    if (meta?.docType) form.append('docType', meta.docType);
    return request<DocumentDto>('/documents', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: form,
    });
  },
  update: (id: string, input: DocumentUpdateInput) =>
    request<DocumentDto>(`/documents/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/documents/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
};

export const phasesApi = {
  list: (projectId: string) =>
    request<PhaseDto[]>(`/projects/${projectId}/phases`),
  create: (projectId: string, input: PhaseCreateInput) =>
    request<PhaseDto>(`/projects/${projectId}/phases`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: PhaseUpdateInput) =>
    request<PhaseDto>(`/phases/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/phases/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  /** Presupuesto teórico vs. gasto imputado real. */
  deviation: (projectId: string) =>
    request<DeviationReportDto>(`/projects/${projectId}/desvio`),
};

export const comparativosApi = {
  list: (projectId?: string) =>
    request<ComparativoDto[]>(
      `/comparativos${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  matriz: (id: string) =>
    request<ComparativoMatrizDto>(`/comparativos/${id}/matriz`),
  create: (input: ComparativoCreateInput) =>
    request<ComparativoDto>('/comparativos', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: ComparativoUpdateInput) =>
    request<ComparativoDto>(`/comparativos/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/comparativos/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  addOferta: (comparativoId: string, input: ComparativoOfertaCreateInput) =>
    request<ComparativoOfertaDto>(`/comparativos/${comparativoId}/ofertas`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateOferta: (
    comparativoId: string,
    ofertaId: string,
    input: ComparativoOfertaUpdateInput,
  ) =>
    request<ComparativoOfertaDto>(
      `/comparativos/${comparativoId}/ofertas/${ofertaId}`,
      {
        method: 'PATCH',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  removeOferta: (comparativoId: string, ofertaId: string) =>
    request<void>(`/comparativos/${comparativoId}/ofertas/${ofertaId}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  adjudicar: (id: string, input: ComparativoAdjudicarInput) =>
    request<ComparativoDto>(`/comparativos/${id}/adjudicar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  ahorro: () => request<SavingsOpportunityDto[]>('/comparativos/ahorro'),
  resumenAhorro: (opportunities: SavingsOpportunityDto[]) =>
    request<{ resumen: string }>('/comparativos/ahorro/resumen', {
      method: 'POST',
      body: JSON.stringify({ opportunities }),
    }),
};

export const partesDiariosApi = {
  listPersonal: (filter: {
    projectId?: string;
    from?: string;
    to?: string;
  }) => {
    const params = new URLSearchParams();
    if (filter.projectId) params.set('projectId', filter.projectId);
    if (filter.from) params.set('from', filter.from);
    if (filter.to) params.set('to', filter.to);
    const qs = params.toString();
    return request<PartePersonalDto[]>(
      `/partes-diarios/personal${qs ? `?${qs}` : ''}`,
    );
  },
  /** `clave`: Idempotency-Key del intento (Fase 20); si falta se genera una nueva. */
  createPersonal: (input: PartePersonalCreateInput, clave?: string) =>
    request<PartePersonalDto>('/partes-diarios/personal', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** Fase 20: PATCH/DELETE exigen If-Match; solo se envía con versión entera positiva. */
  updatePersonal: (
    id: string,
    input: PartePersonalUpdateInput,
    version?: number,
  ) =>
    request<PartePersonalDto>(`/partes-diarios/personal/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(nuevoUuid()),
      },
    }),
  removePersonal: (id: string, version?: number) =>
    request<void>(`/partes-diarios/personal/${id}`, {
      method: 'DELETE',
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(nuevoUuid()),
      },
    }),
  approvePersonal: (id: string, version?: number, clave?: string) =>
    request<PartePersonalDto>(`/partes-diarios/personal/${id}/aprobar`, {
      method: 'POST',
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(clave ?? nuevoUuid()),
      },
    }),
  listMaquinaria: (filter: {
    projectId?: string;
    from?: string;
    to?: string;
  }) => {
    const params = new URLSearchParams();
    if (filter.projectId) params.set('projectId', filter.projectId);
    if (filter.from) params.set('from', filter.from);
    if (filter.to) params.set('to', filter.to);
    const qs = params.toString();
    return request<ParteMaquinariaDto[]>(
      `/partes-diarios/maquinaria${qs ? `?${qs}` : ''}`,
    );
  },
  createMaquinaria: (input: ParteMaquinariaCreateInput, clave?: string) =>
    request<ParteMaquinariaDto>('/partes-diarios/maquinaria', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** PATCH/DELETE exigen If-Match (auditoría de las 20 fases). */
  updateMaquinaria: (
    id: string,
    input: ParteMaquinariaUpdateInput,
    version?: number,
  ) =>
    request<ParteMaquinariaDto>(`/partes-diarios/maquinaria/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  removeMaquinaria: (id: string, version?: number) =>
    request<void>(`/partes-diarios/maquinaria/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  approveMaquinaria: (id: string, version?: number, clave?: string) =>
    request<ParteMaquinariaDto>(`/partes-diarios/maquinaria/${id}/aprobar`, {
      method: 'POST',
      headers: {
        ...ifMatch(version),
        ...idempotencyKey(clave ?? nuevoUuid()),
      },
    }),
};

export const equiposApi = {
  list: (filter: { estado?: string; ownership?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.estado) params.set('estado', filter.estado);
    if (filter.ownership) params.set('ownership', filter.ownership);
    const qs = params.toString();
    return request<EquipoDto[]>(`/equipos${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<EquipoDto>(`/equipos/${id}`),
  create: (input: EquipoCreateInput) =>
    request<EquipoDto>('/equipos', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: EquipoUpdateInput) =>
    request<EquipoDto>(`/equipos/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/equipos/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  listMantenimientos: (equipoId: string) =>
    request<MantenimientoEquipoDto[]>(`/equipos/${equipoId}/mantenimientos`),
  createMantenimiento: (input: MantenimientoCreateInput) =>
    request<MantenimientoEquipoDto>('/equipos/mantenimientos', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeMantenimiento: (id: string) =>
    request<void>(`/equipos/mantenimientos/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
};

export const trabajadoresApi = {
  list: (filter: { activo?: boolean; tipo?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.activo !== undefined)
      params.set('activo', String(filter.activo));
    if (filter.tipo) params.set('tipo', filter.tipo);
    const qs = params.toString();
    return request<TrabajadorDto[]>(`/trabajadores${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<TrabajadorDto>(`/trabajadores/${id}`),
  create: (input: TrabajadorCreateInput) =>
    request<TrabajadorDto>('/trabajadores', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: TrabajadorUpdateInput) =>
    request<TrabajadorDto>(`/trabajadores/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/trabajadores/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
};

/** Solo se envía If-Match con una versión entera positiva (nunca se inventa). */
function versionValida(version?: number | null): version is number {
  return (
    typeof version === 'number' && Number.isInteger(version) && version > 0
  );
}

/** Fase 20: gestión laboral de obra, PRL por trabajador y CAE de subcontratas. */
export const laboralApi = {
  /** Subcontratas para habilitar en CAE (maestro de proveedores, solo activos). */
  subcontratas: () =>
    request<{ id: string; razonSocial: string; tipo: string }[]>(
      '/proveedores?activo=true',
    ),
  requisitos: (trabajadorId: string, fecha?: string) =>
    request<{ requisitos: RequisitoPrlDto[]; control: ResultadoControlPrlCae }>(
      `/laboral/trabajadores/${trabajadorId}/prl${fecha ? `?fecha=${fecha}` : ''}`,
    ),
  crearRequisito: (
    trabajadorId: string,
    input: RequisitoPrlCreateInput,
    clave?: string,
  ) =>
    request<RequisitoPrlDto>(`/laboral/trabajadores/${trabajadorId}/prl`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  editarRequisito: (
    id: string,
    input: RequisitoPrlUpdateInput,
    version?: number,
  ) =>
    request<RequisitoPrlDto>(`/laboral/prl/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(nuevoUuid()),
      },
    }),
  asignaciones: (projectId: string) =>
    request<AsignacionObraDto[]>(`/laboral/obras/${projectId}/asignaciones`),
  asignar: (
    projectId: string,
    input: AsignacionObraCreateInput,
    clave?: string,
  ) =>
    request<AsignacionObraDto>(`/laboral/obras/${projectId}/asignaciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  finalizarAsignacion: (
    id: string,
    input: AsignacionObraFinalizarInput,
    version?: number,
    clave?: string,
  ) =>
    request<AsignacionObraDto>(`/laboral/asignaciones/${id}/finalizar`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(clave ?? nuevoUuid()),
      },
    }),
  cae: (projectId: string) =>
    request<CaeHabilitacionDto[]>(`/laboral/obras/${projectId}/cae`),
  habilitarCae: (
    projectId: string,
    input: CaeHabilitacionCreateInput,
    clave?: string,
  ) =>
    request<CaeHabilitacionDto>(`/laboral/obras/${projectId}/cae`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  editarCae: (
    id: string,
    input: CaeHabilitacionUpdateInput,
    version?: number,
  ) =>
    request<CaeHabilitacionDto>(`/laboral/cae/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(nuevoUuid()),
      },
    }),
  fijarControl: (projectId: string, activo: boolean, version?: number) =>
    request<{ projectId: string; controlActivo: boolean; version: number }>(
      `/laboral/obras/${projectId}/control`,
      {
        method: 'PATCH',
        body: JSON.stringify({ activo }),
        headers: {
          ...(versionValida(version) ? ifMatch(version) : {}),
          ...idempotencyKey(nuevoUuid()),
        },
      },
    ),
  estado: (projectId: string, fecha?: string) =>
    request<EstadoPrlCaeObraDto>(
      `/laboral/obras/${projectId}/estado${fecha ? `?fecha=${fecha}` : ''}`,
    ),
  /* ── Fase 27 ── */
  imputacion: (projectId: string, desde?: string, hasta?: string) => {
    const q = new URLSearchParams();
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    const s = q.toString();
    return request<ImputacionLaboralObraDto>(
      `/laboral/obras/${projectId}/imputacion${s ? `?${s}` : ''}`,
    );
  },
  configuracion: () =>
    request<ConfiguracionPrlCaeDto>('/laboral/configuracion'),
  configurar: (input: ConfigPrlCaeUpdateInput, version?: number) =>
    request<ConfiguracionPrlCaeDto>('/laboral/configuracion', {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(nuevoUuid()),
      },
    }),
  alertas: (filtro: { projectId?: string; estado?: string } = {}) => {
    const q = new URLSearchParams();
    if (filtro.projectId) q.set('projectId', filtro.projectId);
    if (filtro.estado) q.set('estado', filtro.estado);
    const s = q.toString();
    return request<AlertaPrlCaeDto[]>(`/laboral/alertas${s ? `?${s}` : ''}`);
  },
  revisarAlerta: (id: string, nota: string, version?: number, clave?: string) =>
    request<AlertaPrlCaeDto>(`/laboral/alertas/${id}/revisar`, {
      method: 'POST',
      body: JSON.stringify({ nota }),
      headers: {
        ...(versionValida(version) ? ifMatch(version) : {}),
        ...idempotencyKey(clave ?? nuevoUuid()),
      },
    }),
  actividadCertificacion: (certId: string) =>
    request<ActividadLaboralCertDto>(
      `/subcontratas/certificaciones/${certId}/actividad-laboral`,
    ),
};

export const costControlApi = {
  get: (projectId: string) =>
    request<CostControlDto>(`/projects/${projectId}/cost-control`),
  /** Margen bruto, desviación por partida, retenciones e IVA de la obra. */
  economics: (projectId: string) =>
    request<ObraEconomicsDto>(`/projects/${projectId}/economics`),
  /** Cuadro de márgenes de la cartera (presupuestado, comprometido, real…). */
  cuadro: (f: {
    estado?: string;
    q?: string;
    desde?: string;
    hasta?: string;
    soloAlertas?: boolean;
  }) =>
    request<CuadroMargenesDto>(
      `/cost-control/margenes${qs({
        estado: f.estado,
        q: f.q,
        desde: f.desde,
        hasta: f.hasta,
        soloAlertas: f.soloAlertas ? 'true' : undefined,
      })}`,
    ),
  margenesObra: (projectId: string, f: { desde?: string; hasta?: string }) =>
    request<MargenesObraDto>(`/projects/${projectId}/margenes${qs(f)}`),
  control: (projectId: string) =>
    request<ControlPresupuestarioDto>(
      `/projects/${projectId}/control-presupuestario`,
    ),
  configurarControl: (
    projectId: string,
    input: ControlPresupuestarioUpdateInput,
    version: number,
  ) =>
    request<ControlPresupuestarioDto>(
      `/projects/${projectId}/control-presupuestario`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
        headers: {
          ...(version > 0 ? ifMatch(version) : {}),
          ...idempotencyKey(nuevoUuid()),
        },
      },
    ),
};

export const invoicesApi = {
  cotejoRecepciones: async (id: string) =>
    cotejoRecepcionesDtoSchema.parse(
      await request<unknown>(`/invoices/${id}/cotejo-recepciones`),
    ),
  aprobarCotejoRecepciones: async (
    id: string,
    version: number,
    clave: string,
  ) =>
    cotejoRecepcionesDtoSchema.parse(
      await request<unknown>(`/invoices/${id}/aprobar-cotejo-recepciones`, {
        method: 'POST',
        headers: {
          ...(versionValida(version) ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      }),
    ),
  list: (kind: string, status: string, search: string) => {
    const params = new URLSearchParams();
    if (kind) params.set('kind', kind);
    if (status) params.set('status', status);
    if (search) params.set('search', search);
    const qs = params.toString();
    return request<InvoiceDto[]>(`/invoices${qs ? `?${qs}` : ''}`);
  },
  /** Listado paginado en servidor (la API responde `PaginaDto` si hay `page`). */
  listPaginado: (f: {
    kind?: string;
    status?: string;
    search?: string;
    projectId?: string;
    page: number;
    pageSize: number;
  }) => request<PaginaDto<InvoiceDto>>(`/invoices${filtrosAQuery(f)}`),
  get: (id: string) => request<InvoiceDto>(`/invoices/${id}`),
  /** `clave`: Idempotency-Key del intento; si falta se genera una nueva. */
  create: (input: InvoiceCreateInput, clave?: string) =>
    request<InvoiceDto>('/invoices', {
      method: 'POST',
      headers: idempotencyKey(clave ?? nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: InvoiceUpdateInput, version?: number) =>
    request<InvoiceDto>(`/invoices/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  approve: (id: string) =>
    request<InvoiceDto>(`/invoices/${id}/aprobar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  markPaid: (id: string, justificacionSod?: string) =>
    request<InvoiceDto>(`/invoices/${id}/pagar`, {
      method: 'POST',
      ...(justificacionSod && {
        body: JSON.stringify({ justificacionSod }),
      }),
      headers: idempotencyKey(nuevoUuid()),
    }),
  /**
   * Anula la factura. Fuera de borrador la API exige `motivo` (5-500
   * caracteres); siempre se envía un cuerpo JSON, aunque sea `{}`.
   */
  cancel: (id: string, motivo?: string) =>
    request<InvoiceDto>(`/invoices/${id}/anular`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(motivo ? { motivo } : {}),
    }),
  /** Crea la factura rectificativa (total o por diferencias) en borrador. */
  rectify: (id: string, input: InvoiceRectifyInput, clave?: string) =>
    request<InvoiceDto>(`/invoices/${id}/rectificar`, {
      method: 'POST',
      headers: idempotencyKey(clave ?? nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/invoices/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const certificationsApi = {
  listPaginado: (f: {
    projectId: string;
    status?: string;
    page: number;
    pageSize: number;
  }) =>
    request<PaginaDto<CertificationDto>>(`/certifications${filtrosAQuery(f)}`),
  list: (projectId: string) =>
    request<CertificationDto[]>(`/certifications?projectId=${projectId}`),
  create: (input: CertificationCreateInput, clave?: string) =>
    request<CertificationDto>('/certifications', {
      method: 'POST',
      headers: idempotencyKey(clave ?? nuevoUuid()),
      body: JSON.stringify(input),
    }),
  invoice: (id: string, input: CertificationInvoiceInput) =>
    request<CertificationDto>(`/certifications/${id}/facturar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  /** Certificación rectificativa: fija un nuevo acumulado a origen (puede bajar). */
  rectify: (id: string, input: CertificationRectifyInput) =>
    request<CertificationDto>(`/certifications/${id}/rectificar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/certifications/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const certificationLinesApi = {
  list: (certId: string) =>
    request<CertificationLineDto[]>(`/certifications/${certId}/lines`),
  create: (certId: string, input: CertificationLineCreateInput) =>
    request<CertificationLineDto>(`/certifications/${certId}/lines`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (
    certId: string,
    lineId: string,
    input: Partial<CertificationLineCreateInput>,
    version?: number,
  ) =>
    request<CertificationLineDto>(`/certifications/${certId}/lines/${lineId}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  remove: (certId: string, lineId: string, version?: number) =>
    request<void>(`/certifications/${certId}/lines/${lineId}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const purchaseOrdersApi = {
  list: (options: {
    search?: string;
    status?: PurchaseOrderStatus | '';
    projectId?: string;
    contactId?: string;
    receiving?: boolean;
  }) => {
    const params = new URLSearchParams();
    if (options.search) params.set('search', options.search);
    if (options.status) params.set('status', options.status);
    if (options.projectId) params.set('projectId', options.projectId);
    if (options.contactId) params.set('contactId', options.contactId);
    if (options.receiving) params.set('receiving', 'true');
    const qs = params.toString();
    return request<PurchaseOrderDto[]>(`/purchase-orders${qs ? `?${qs}` : ''}`);
  },
  traceability: (projectId?: string) =>
    request<TraceabilityReportDto>(
      `/purchase-orders/trazabilidad${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  create: (input: PurchaseOrderCreateInput) =>
    request<PurchaseOrderDto>('/purchase-orders', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  get: (id: string) => request<PurchaseOrderDto>(`/purchase-orders/${id}`),
  update: (id: string, input: PurchaseOrderUpdateInput, version?: number) =>
    request<PurchaseOrderDto>(`/purchase-orders/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  close: (id: string) =>
    request<PurchaseOrderDto>(`/purchase-orders/${id}/cerrar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  cancel: (id: string) =>
    request<PurchaseOrderDto>(`/purchase-orders/${id}/anular`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/purchase-orders/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const deliveryNotesApi = {
  listPaginado: (f: {
    search?: string;
    status?: string;
    projectId?: string;
    page: number;
    pageSize: number;
  }) =>
    request<PaginaDto<DeliveryNoteDto>>(`/delivery-notes${filtrosAQuery(f)}`),
  list: (options: {
    search?: string;
    status?: DeliveryNoteStatus | '';
    contactId?: string;
    availableForContact?: string;
  }) => {
    const params = new URLSearchParams();
    if (options.search) params.set('search', options.search);
    if (options.status) params.set('status', options.status);
    if (options.contactId) params.set('contactId', options.contactId);
    if (options.availableForContact) {
      params.set('availableForContact', options.availableForContact);
    }
    const qs = params.toString();
    return request<DeliveryNoteDto[]>(`/delivery-notes${qs ? `?${qs}` : ''}`);
  },
  create: (input: DeliveryNoteCreateInput) =>
    request<DeliveryNoteDto>('/delivery-notes', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: DeliveryNoteUpdateInput, version?: number) =>
    request<DeliveryNoteDto>(`/delivery-notes/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  validate: (id: string) =>
    request<DeliveryNoteDto>(`/delivery-notes/${id}/validar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  /** Devuelve un albarán validado (sin factura) a pendiente, con motivo. */
  returnToPending: (id: string, input: DeliveryNoteReturnInput) =>
    request<DeliveryNoteDto>(`/delivery-notes/${id}/devolver`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/delivery-notes/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const ocrApi = {
  /** Estado del pipeline: avisa en la interfaz si falta la clave de la API. */
  status: () =>
    request<{ enabled: boolean; model: string | null }>('/ocr/estado'),
};

export const validationApi = {
  list: (status: string) =>
    request<ValidationItemDto[]>(
      `/validacion${status ? `?status=${status}` : ''}`,
    ),
  /** Relanza la lectura del documento con el modelo de visión. */
  reprocess: (documentId: string) =>
    request<{ documentId: string; status: string }>(
      `/documents/${documentId}/extraer`,
      { method: 'POST', headers: idempotencyKey(nuevoUuid()) },
    ),
  validate: (documentId: string, input: ExtractionValidateInput) =>
    request<ValidationResultDto>(`/validacion/${documentId}/validar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  reject: (documentId: string) =>
    request<void>(`/validacion/${documentId}/rechazar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
};

export const complianceApi = {
  /** Panel de homologación; `todos` incluye los no sujetos a control. */
  list: (todos = false) =>
    request<ComplianceSummaryDto[]>(`/cumplimiento${todos ? '?todos=1' : ''}`),
  summary: (contactId: string) =>
    request<ComplianceSummaryDto>(`/contacts/${contactId}/cumplimiento`),
  setRequired: (contactId: string, required: boolean) =>
    request<ComplianceSummaryDto>(
      `/contacts/${contactId}/cumplimiento/exigir`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify({ required }),
      },
    ),
  addDoc: (contactId: string, input: ComplianceDocCreateInput) =>
    request<ComplianceDocDto>(
      `/contacts/${contactId}/cumplimiento/documentos`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  updateDoc: (docId: string, input: ComplianceDocUpdateInput) =>
    request<ComplianceDocDto>(`/cumplimiento/documentos/${docId}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeDoc: (docId: string) =>
    request<void>(`/cumplimiento/documentos/${docId}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  block: (contactId: string, reason: string) =>
    request<ComplianceSummaryDto>(
      `/contacts/${contactId}/cumplimiento/bloquear`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify({ reason }),
      },
    ),
  unblock: (contactId: string) =>
    request<ComplianceSummaryDto>(
      `/contacts/${contactId}/cumplimiento/desbloquear`,
      { method: 'POST', headers: idempotencyKey(nuevoUuid()) },
    ),
  grantWaiver: (contactId: string, input: ComplianceWaiverInput) =>
    request<ComplianceWaiverDto>(
      `/contacts/${contactId}/cumplimiento/exencion`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  revokeWaiver: (contactId: string) =>
    request<void>(`/contacts/${contactId}/cumplimiento/exencion`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  alertas: (days = 30) =>
    request<ComplianceAlertDto[]>(`/cumplimiento/alertas?days=${days}`),
};

export const permisosApi = {
  list: (projectId?: string, status?: PermisoStatus) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (status) params.set('status', status);
    const qs = params.toString();
    return request<PermisoPublicoDto[]>(`/permisos${qs ? `?${qs}` : ''}`);
  },
  alertas: (projectId?: string) =>
    request<PermisoAlertItem[]>(
      `/permisos/alertas${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  get: (id: string) => request<PermisoPublicoDto>(`/permisos/${id}`),
  create: (input: PermisoCreateInput, clave?: string) =>
    request<PermisoPublicoDto>('/permisos', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** Fase 21: PATCH/DELETE exigen If-Match. */
  update: (id: string, input: PermisoUpdateInput, version?: number) =>
    request<PermisoPublicoDto>(`/permisos/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/permisos/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const contratosObraApi = {
  list: (projectId?: string, estadoFirma?: ContratoObraEstadoFirma) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (estadoFirma) params.set('estadoFirma', estadoFirma);
    const qs = params.toString();
    return request<ContratoObraDto[]>(`/contratos-obra${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<ContratoObraDto>(`/contratos-obra/${id}`),
  create: (input: ContratoObraCreateInput, clave?: string) =>
    request<ContratoObraDto>('/contratos-obra', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** Fase 21: PATCH/DELETE exigen If-Match. */
  update: (id: string, input: ContratoObraUpdateInput, version?: number) =>
    request<ContratoObraDto>(`/contratos-obra/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/contratos-obra/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  listAnexos: (id: string) =>
    request<ContratoObraAnexoDto[]>(`/contratos-obra/${id}/anexos`),
  addAnexo: (id: string, input: ContratoObraAnexoCreateInput, clave?: string) =>
    request<ContratoObraAnexoDto>(`/contratos-obra/${id}/anexos`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  validarCAE: (id: string) =>
    request<ComplianceSummaryDto>(`/contratos-obra/${id}/cae`),
};

export const actasRecepcionApi = {
  list: (projectId?: string, tipo?: ActaRecepcionTipo) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (tipo) params.set('tipo', tipo);
    const qs = params.toString();
    return request<ActaRecepcionDto[]>(`/actas-recepcion${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<ActaRecepcionDto>(`/actas-recepcion/${id}`),
  create: (input: ActaRecepcionCreateInput, clave?: string) =>
    request<ActaRecepcionDto>('/actas-recepcion', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** Fase 21: PATCH/DELETE exigen If-Match. */
  update: (id: string, input: ActaRecepcionUpdateInput, version?: number) =>
    request<ActaRecepcionDto>(`/actas-recepcion/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/actas-recepcion/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  listRepasos: (id: string) =>
    request<ActaRecepcionRepasoDto[]>(`/actas-recepcion/${id}/repasos`),
  progreso: (id: string) =>
    request<{ total: number; subsanados: number; pctSubsanado: number }>(
      `/actas-recepcion/${id}/progreso`,
    ),
  addRepaso: (id: string, input: RepasoCreateInput, clave?: string) =>
    request<ActaRecepcionRepasoDto>(`/actas-recepcion/${id}/repasos`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  updateRepaso: (
    repasoId: string,
    input: RepasoUpdateInput,
    version?: number,
  ) =>
    request<ActaRecepcionRepasoDto>(`/actas-recepcion/repasos/${repasoId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  firmar: (id: string, version?: number, clave?: string) =>
    request<ActaRecepcionDto>(`/actas-recepcion/${id}/firmar`, {
      method: 'POST',
      headers: {
        ...ifMatch(version),
        ...idempotencyKey(clave ?? nuevoUuid()),
      },
    }),
};

export const incidenciasPRLApi = {
  list: (projectId?: string, estado?: IncidenciaPRLEstado) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (estado) params.set('estado', estado);
    const qs = params.toString();
    return request<IncidenciaPRLDto[]>(`/incidencias-prl${qs ? `?${qs}` : ''}`);
  },
  fueraDePlazo: (projectId?: string) =>
    request<IncidenciaPRLDto[]>(
      `/incidencias-prl/fuera-de-plazo${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  get: (id: string) => request<IncidenciaPRLDto>(`/incidencias-prl/${id}`),
  create: (input: IncidenciaPRLCreateInput, clave?: string) =>
    request<IncidenciaPRLDto>('/incidencias-prl', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave ?? nuevoUuid()),
    }),
  /** Fase 21: PATCH/DELETE exigen If-Match. */
  update: (id: string, input: IncidenciaPRLUpdateInput, version?: number) =>
    request<IncidenciaPRLDto>(`/incidencias-prl/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  remove: (id: string, version?: number) =>
    request<void>(`/incidencias-prl/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export const bimApi = {
  list: (projectId: string) =>
    request<BimModelDto[]>(`/bim/models?projectId=${projectId}`),
  get: (id: string) => request<BimModelDto>(`/bim/models/${id}`),
  upload: (file: File, projectId: string, name: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('projectId', projectId);
    form.append('name', name);
    return request<BimModelDto>('/bim/models', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: form,
    });
  },
  remove: (id: string) =>
    request<void>(`/bim/models/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  listLinks: (modelId: string) =>
    request<BimElementLinkDto[]>(`/bim/models/${modelId}/links`),
  upsertLink: (
    modelId: string,
    globalId: string,
    input: BimElementLinkUpsertInput,
  ) =>
    request<BimElementLinkDto>(
      `/bim/models/${modelId}/links/${encodeURIComponent(globalId)}`,
      {
        method: 'PUT',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  /**
   * Descarga el `.ifc` original ya autenticado, como buffer — el visor 3D
   * lo necesita en memoria (`IfcAPI.OpenModel`), y `/bim/models/:id/file`
   * exige `Authorization: Bearer`, que un `<img>`/`src` de navegador nunca
   * manda por su cuenta.
   */
  fetchModelBuffer: async (id: string): Promise<ArrayBuffer> => {
    const session = readStoredSession();
    const res = await fetch(`${API_URL}/bim/models/${id}/file`, {
      headers: session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {},
    });
    if (!res.ok) throw new ApiError(`Error ${res.status}`, res.status);
    return res.arrayBuffer();
  },
};

export const contractAiApi = {
  auditar: (input: ContractAuditRequestInput) =>
    request<ContractAuditDto>('/contract-ai/auditar', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  list: (projectId?: string) =>
    request<ContractAuditDto[]>(
      `/contract-ai/auditorias${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  get: (id: string) =>
    request<ContractAuditDto>(`/contract-ai/auditorias/${id}`),
};

export const treasuryApi = {
  milestones: (options: {
    direction?: string;
    status?: string;
    liquidacion?: string;
    from?: string;
    to?: string;
  }) => {
    const params = new URLSearchParams();
    if (options.direction) params.set('direction', options.direction);
    if (options.status) params.set('status', options.status);
    if (options.from) params.set('from', options.from);
    if (options.to) params.set('to', options.to);
    if (options.liquidacion) params.set('liquidacion', options.liquidacion);
    const qs = params.toString();
    return request<MilestoneDto[]>(`/treasury/milestones${qs ? `?${qs}` : ''}`);
  },
  milestoneDetail: (id: string) =>
    request<MilestoneDetailDto>(`/treasury/milestones/${id}`),
  /** Cobro o pago total o parcial; `clave` se reutiliza en los reintentos del mismo intento. */
  settle: (
    id: string,
    input: SettlementCreateInput,
    version: number,
    clave: string,
  ) =>
    request<MilestoneDetailDto>(`/treasury/milestones/${id}/liquidaciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
  cancelSettlement: (settlementId: string, motivo: string, version: number) =>
    request<MilestoneDetailDto>(
      `/treasury/liquidaciones/${settlementId}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      },
    ),
  pay: (id: string, justificacionSod?: string) =>
    request<void>(`/treasury/milestones/${id}/pagar`, {
      method: 'POST',
      ...(justificacionSod && {
        body: JSON.stringify({ justificacionSod }),
      }),
      headers: idempotencyKey(nuevoUuid()),
    }),
  reopen: (id: string) =>
    request<void>(`/treasury/milestones/${id}/reabrir`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  setPaymentInstrument: (id: string, input: SetPaymentInstrumentInput) =>
    request<void>(`/treasury/milestones/${id}/instrumento`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  crossedMaturities: (from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return request<CrossedMaturitiesReportDto>(
      `/treasury/vencimientos-cruzados${qs ? `?${qs}` : ''}`,
    );
  },
  cashflow: (groupBy: CashflowGrouping, from?: string, to?: string) => {
    const params = new URLSearchParams({ groupBy });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return request<CashflowReportDto>(`/treasury/cashflow?${params}`);
  },
  illiquidity: (from?: string) =>
    request<IlliquidityProjectionDto>(
      `/treasury/iliquidez${from ? `?from=${from}` : ''}`,
    ),
  listBankAccounts: (activa?: boolean) =>
    request<BankAccountDto[]>(
      `/treasury/cuentas${activa !== undefined ? `?activa=${activa}` : ''}`,
    ),
  createBankAccount: (input: BankAccountCreateInput) =>
    request<BankAccountDto>('/treasury/cuentas', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateBankAccount: (id: string, input: BankAccountUpdateInput) =>
    request<BankAccountDto>(`/treasury/cuentas/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
};

export interface BankTransactionSuggestionDto {
  transactionId: string;
  candidates: MatchCandidate[];
}

export const bankReconciliationApi = {
  import: (bankAccountId: string, format: BankStatementFormat, file: File) => {
    const form = new FormData();
    form.append('bankAccountId', bankAccountId);
    form.append('format', format);
    form.append('file', file);
    return request<BankImportSummaryDto>('/bank-reconciliation/importar', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: form,
    });
  },
  list: (bankAccountId?: string, reconciled?: boolean) => {
    const params = new URLSearchParams();
    if (bankAccountId) params.set('bankAccountId', bankAccountId);
    if (reconciled !== undefined) params.set('reconciled', String(reconciled));
    const qs = params.toString();
    return request<BankTransactionDto[]>(
      `/bank-reconciliation/transacciones${qs ? `?${qs}` : ''}`,
    );
  },
  suggestions: (bankAccountId: string) =>
    request<BankTransactionSuggestionDto[]>(
      `/bank-reconciliation/sugerencias?bankAccountId=${bankAccountId}`,
    ),
  reconcile: (transactionId: string, milestoneId: string) =>
    request<void>(
      `/bank-reconciliation/transacciones/${transactionId}/conciliar`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify({ milestoneId }),
      },
    ),
  unreconcile: (transactionId: string) =>
    request<void>(
      `/bank-reconciliation/transacciones/${transactionId}/desconciliar`,
      { method: 'POST', headers: idempotencyKey(nuevoUuid()) },
    ),
};

export const changeOrdersApi = {
  list: (filter: { projectId?: string; estado?: string }) => {
    const params = new URLSearchParams();
    if (filter.projectId) params.set('projectId', filter.projectId);
    if (filter.estado) params.set('estado', filter.estado);
    const qs = params.toString();
    return request<ChangeOrderDto[]>(`/change-orders${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<ChangeOrderDto>(`/change-orders/${id}`),
  create: (input: ChangeOrderCreateInput) =>
    request<ChangeOrderDto>('/change-orders', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (id: string, input: ChangeOrderUpdateInput) =>
    request<ChangeOrderDto>(`/change-orders/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/change-orders/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  enviar: (id: string, input: ChangeOrderEnviarInput) =>
    request<ChangeOrderDto>(`/change-orders/${id}/enviar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  resolver: (id: string, input: ChangeOrderResolverInput) =>
    request<ChangeOrderDto>(`/change-orders/${id}/resolver`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
};

export const offlineFieldApi = {
  listFichajes: (projectId?: string) =>
    request<FichajeDto[]>(
      `/fichajes${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  createFichaje: (input: FichajeCreateInput) =>
    request<FichajeDto>('/fichajes', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  listChecklists: (projectId?: string) =>
    request<PrlChecklistDto[]>(
      `/checklist-prl${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  createChecklist: (input: PrlChecklistCreateInput) =>
    request<PrlChecklistDto>('/checklist-prl', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
};

export const esgApi = {
  listFactores: (activo?: boolean) =>
    request<EsgFactorDto[]>(
      `/esg/factores${activo !== undefined ? `?activo=${activo}` : ''}`,
    ),
  createFactor: (input: EsgFactorCreateInput) =>
    request<EsgFactorDto>('/esg/factores', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  listRegistros: (projectId?: string) =>
    request<EsgRegistroEmisionDto[]>(
      `/esg/registros${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  createRegistro: (input: EsgRegistroCreateInput) =>
    request<EsgRegistroEmisionDto>('/esg/registros', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeRegistro: (id: string) =>
    request<void>(`/esg/registros/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  informe: (projectId: string) =>
    request<EsgInformeDto>(`/esg/informe?projectId=${projectId}`),
  listVales: (projectId?: string) =>
    request<RcdValeDto[]>(
      `/esg/rcd/vales${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  createVale: (input: RcdValeCreateInput) =>
    request<RcdValeDto>('/esg/rcd/vales', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeVale: (id: string) =>
    request<void>(`/esg/rcd/vales/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  informeRcd: (projectId: string) =>
    request<RcdInformeDto>(`/esg/rcd/informe?projectId=${projectId}`),
};

export const realEstateApi = {
  listUnits: (projectId?: string) =>
    request<RealEstateUnitDto[]>(
      `/real-estate/units${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  getUnit: (id: string) =>
    request<RealEstateUnitDto>(`/real-estate/units/${id}`),
  createUnit: (input: RealEstateUnitCreateInput) =>
    request<RealEstateUnitDto>('/real-estate/units', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateUnit: (id: string, input: RealEstateUnitUpdateInput) =>
    request<RealEstateUnitDto>(`/real-estate/units/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeUnit: (id: string) =>
    request<void>(`/real-estate/units/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  commercialization: (projectId: string) =>
    request<{
      projectId: string;
      vendidasPct: number;
      entregadasPct: number;
      total: number;
    }>(`/real-estate/comercializacion?projectId=${projectId}`),
  listReservations: (unitId?: string) =>
    request<RealEstateReservationDto[]>(
      `/real-estate/reservations${unitId ? `?unitId=${unitId}` : ''}`,
    ),
  createReservation: (input: RealEstateReservationCreateInput) =>
    request<RealEstateReservationDto>('/real-estate/reservations', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  cancelReservation: (id: string, input: RealEstateReservationCancelInput) =>
    request<RealEstateReservationDto>(
      `/real-estate/reservations/${id}/cancelar`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  signContract: (id: string, input: RealEstateReservationContractInput) =>
    request<RealEstateReservationDto>(
      `/real-estate/reservations/${id}/contrato`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  signDeed: (id: string, input: RealEstateReservationDeedInput) =>
    request<RealEstateReservationDto>(
      `/real-estate/reservations/${id}/escritura`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  listPayments: (reservationId: string) =>
    request<RealEstatePaymentMilestoneDto[]>(
      `/real-estate/reservations/${reservationId}/cobros`,
    ),
  createPayment: (
    reservationId: string,
    input: RealEstatePaymentMilestoneCreateInput,
  ) =>
    request<RealEstatePaymentMilestoneDto>(
      `/real-estate/reservations/${reservationId}/cobros`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  payPayment: (id: string) =>
    request<void>(`/real-estate/cobros/${id}/cobrar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  getKeyHandover: (reservationId: string) =>
    request<RealEstateKeyHandoverDto | null>(
      `/real-estate/reservations/${reservationId}/entrega-llaves`,
    ),
  createKeyHandover: (
    reservationId: string,
    input: RealEstateKeyHandoverCreateInput,
  ) =>
    request<RealEstateKeyHandoverDto>(
      `/real-estate/reservations/${reservationId}/entrega-llaves`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  listIncidents: (unitId?: string) =>
    request<PostventaIncidentDto[]>(
      `/real-estate/postventa${unitId ? `?unitId=${unitId}` : ''}`,
    ),
  createIncident: (input: PostventaIncidentCreateInput) =>
    request<PostventaIncidentDto>('/real-estate/postventa', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateIncidentStatus: (
    id: string,
    input: PostventaIncidentUpdateStatusInput,
  ) =>
    request<PostventaIncidentDto>(`/real-estate/postventa/${id}/estado`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
};

export const investorsApi = {
  listInvestors: () => request<InvestorDto[]>('/investors'),
  createInvestor: (input: InvestorCreateInput) =>
    request<InvestorDto>('/investors', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateInvestor: (id: string, input: InvestorUpdateInput) =>
    request<InvestorDto>(`/investors/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  listAccounts: (projectId?: string) =>
    request<InvestmentAccountDto[]>(
      `/investment-accounts${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  getAccount: (id: string) =>
    request<InvestmentAccountDto>(`/investment-accounts/${id}`),
  createAccount: (input: InvestmentAccountCreateInput) =>
    request<InvestmentAccountDto>('/investment-accounts', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  updateAccount: (id: string, input: InvestmentAccountUpdateInput) =>
    request<InvestmentAccountDto>(`/investment-accounts/${id}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  removeAccount: (id: string) =>
    request<void>(`/investment-accounts/${id}`, {
      method: 'DELETE',
      headers: idempotencyKey(nuevoUuid()),
    }),
  report: (id: string, discountRate: number, asOfDate?: string) => {
    const params = new URLSearchParams({ discountRate: String(discountRate) });
    if (asOfDate) params.set('asOfDate', asOfDate);
    return request<InvestmentAccountReportDto>(
      `/investment-accounts/${id}/informe?${params}`,
    );
  },
  listParticipations: (accountId: string) =>
    request<ParticipationDto[]>(
      `/investment-accounts/${accountId}/participations`,
    ),
  createParticipation: (accountId: string, input: ParticipationCreateInput) =>
    request<ParticipationDto>(
      `/investment-accounts/${accountId}/participations`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  updateParticipation: (
    accountId: string,
    participationId: string,
    input: ParticipationUpdateInput,
  ) =>
    request<ParticipationDto>(
      `/investment-accounts/${accountId}/participations/${participationId}`,
      {
        method: 'PATCH',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  removeParticipation: (accountId: string, participationId: string) =>
    request<void>(
      `/investment-accounts/${accountId}/participations/${participationId}`,
      { method: 'DELETE', headers: idempotencyKey(nuevoUuid()) },
    ),
  listCashflows: (accountId: string) =>
    request<InvestmentCashflowDto[]>(
      `/investment-accounts/${accountId}/cashflows`,
    ),
  createCashflow: (accountId: string, input: InvestmentCashflowCreateInput) =>
    request<InvestmentCashflowDto>(
      `/investment-accounts/${accountId}/cashflows`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  distribute: (accountId: string, input: DistributeDividendInput) =>
    request<DistributeDividendResultDto>(
      `/investment-accounts/${accountId}/distribuir`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
};

export const budgetsApi = {
  /** Presupuestos de una obra, paginados en servidor. */
  listPaginadoPorObra: (
    projectId: string,
    f: { status?: string; page: number; pageSize: number },
  ) =>
    request<PaginaDto<BudgetDto>>(
      `/projects/${projectId}/budgets${filtrosAQuery(f)}`,
    ),
  /** Lista los presupuestos de una obra (sin partidas). */
  listByProject: (projectId: string) =>
    request<BudgetDto[]>(`/projects/${projectId}/budgets`),

  /** Detalle de un presupuesto con el árbol de partidas. */
  getDetail: (id: string) => request<BudgetDetailDto>(`/budgets/${id}`),

  /** Crea un presupuesto manual vacío para una obra. */
  create: (projectId: string, input: BudgetCreateInput) =>
    request<BudgetDto>(`/projects/${projectId}/budgets`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),

  /** Actualiza nombre, estado o notas de un presupuesto. */
  update: (id: string, input: BudgetUpdateInput, version?: number) =>
    request<BudgetDto>(`/budgets/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),

  /** Nueva versión (borrador) con las mismas partidas: así se corrige un presupuesto activo o cerrado. */
  duplicate: (id: string, input: BudgetDuplicateInput = {}) =>
    request<BudgetDto>(`/budgets/${id}/duplicar`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),

  /** Borrado lógico del presupuesto. */
  remove: (id: string, version?: number) =>
    request<void>(`/budgets/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),

  /**
   * Importa un archivo .bc3 (Presto/FIEBDC-3) como nuevo presupuesto.
   * @param projectId  UUID de la obra
   * @param file       Archivo .bc3 seleccionado por el usuario
   * @param name       Nombre del presupuesto (por defecto = nombre del archivo)
   */
  importBc3: (
    projectId: string,
    file: File,
    name?: string,
  ): Promise<Bc3ImportResultDto> => {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);
    return request<Bc3ImportResultDto>(
      `/projects/${projectId}/budgets/import/bc3`,
      { method: 'POST', headers: idempotencyKey(nuevoUuid()), body: form },
    );
  },

  // ── Partidas ────────────────────────────────────────────────────────────────

  createItem: (budgetId: string, input: BudgetItemCreateInput) =>
    request<BudgetItemDto>(`/budgets/${budgetId}/items`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),

  updateItem: (
    itemId: string,
    input: BudgetItemUpdateInput,
    version?: number,
  ) =>
    request<BudgetItemDto>(`/budget-items/${itemId}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),

  removeItem: (itemId: string, version?: number) =>
    request<void>(`/budget-items/${itemId}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export interface DashboardResumenDto {
  obras: { total: number; enCurso: number; contratado: number };
  certificaciones: {
    totalCertificado: number;
    retencionAcumulada: number;
    certsPendientesFacturar: number;
  };
  tesoreria: {
    pendienteCobro: number;
    pendientePago: number;
    vencidoCobro: number;
    vencidoPago: number;
  };
  compras: { pedidosPendientes: number; importePedidosPendientes: number };
  facturas: { ventaBorradores: number; compraBorradores: number };
}

export const usersApi = {
  list: () => request<UserDto[]>('/users'),
  create: (input: UserCreateInput) =>
    request<UserDto>('/users', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  update: (
    id: string,
    input: Partial<{ fullName: string; role: string; isActive: boolean }>,
    version: number,
  ) =>
    request<UserDto>(`/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  remove: (id: string, version: number) =>
    request<void>(`/users/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  listAccess: (id: string) => request<string[]>(`/users/${id}/acceso-obras`),
  setAccess: (id: string, projectIds: string[]) =>
    request<void>(`/users/${id}/acceso-obras`, {
      method: 'PUT',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify({ projectIds }),
    }),
};

export interface CopilotoMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CopilotoResponseDto {
  answer: string;
  toolsUsed: string[];
}

export type CopilotoStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string }
  | { type: 'done'; toolsUsed: string[] }
  | { type: 'error'; message: string };

/**
 * `POST /copiloto/query/stream` — Server-Sent Events, no JSON: `EventSource`
 * no admite `POST` con cuerpo ni cabeceras propias, así que se consume con
 * `fetch` + el `ReadableStream` de `res.body`, troceando por `\n\n` (cada
 * evento SSE) y parseando la línea `data: {...}` de cada uno.
 *
 * Simplificación deliberada frente a `request()`: sin el reintento
 * automático de `POST /auth/refresh` en un 401 a mitad de sesión — añadirlo
 * a un flujo de streaming complica bastante el manejo (habría que reabrir
 * la conexión y no perder lo ya emitido) para un caso borde poco frecuente
 * en un panel de chat que el usuario ya tiene abierto con sesión iniciada.
 */
async function streamCopiloto(
  question: string,
  history: CopilotoMessage[],
  onEvent: (event: CopilotoStreamEvent) => void,
): Promise<void> {
  const session = readStoredSession();
  const res = await fetch(`${API_URL}/copiloto/query/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {}),
    },
    body: JSON.stringify({ question, history }),
  });
  if (!res.ok || !res.body) {
    throw new ApiError(`Error ${res.status}`, res.status, []);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (line) onEvent(JSON.parse(line.slice(6)) as CopilotoStreamEvent);
    }
  }
}

export const copilotoApi = {
  query: (question: string, history: CopilotoMessage[]) =>
    request<CopilotoResponseDto>('/copiloto/query', {
      method: 'POST',
      body: JSON.stringify({ question, history }),
    }),
  queryStream: streamCopiloto,
};

export interface InformeMensualDto {
  markdown: string;
  mes: string;
  projectId: string | null;
  generatedAt: string;
}

export const informesApi = {
  generarMensual: (mes: string, projectId?: string) =>
    request<InformeMensualDto>(
      `/informes/mensual?mes=${mes}${projectId ? `&projectId=${projectId}` : ''}`,
      { method: 'POST' },
    ),
  enviarEmail: (markdown: string, mes: string, to: string[]) =>
    request<{ sent: boolean }>('/informes/mensual/email', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify({ markdown, mes, to }),
    }),
};

export interface ObrasKpiRow {
  projectId: string;
  code: string;
  name: string;
  status: string;
  contractAmount: number;
  totalCertificado: number;
  pctCertificado: number;
  costReal: number;
  margenBruto: number;
  margenPct: number;
}

export const dashboardApi = {
  resumen: () => request<DashboardResumenDto>('/dashboard/resumen'),
  obrasKpi: () => request<ObrasKpiRow[]>('/dashboard/obras'),
};

export const alertsApi = {
  listRules: () => request<AlertRuleDto[]>('/alerts/rules'),
  updateRule: (type: AlertRuleType, input: AlertRuleUpdateInput) =>
    request<AlertRuleDto>(`/alerts/rules/${type}`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  listNotifications: (onlyUnread = false) =>
    request<NotificationDto[]>(
      `/alerts/notifications${onlyUnread ? '?unread=true' : ''}`,
    ),
  unreadCount: () =>
    request<{ count: number }>('/alerts/notifications/no-leidas'),
  markRead: (id: string) =>
    request<void>(`/alerts/notifications/${id}/leer`, {
      method: 'PATCH',
      headers: idempotencyKey(nuevoUuid()),
    }),
  markAllRead: () =>
    request<void>('/alerts/notifications/marcar-todas-leidas', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  run: () =>
    request<NotificationsRunSummaryDto>('/alerts/run', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
};

export const searchApi = {
  search: (q: string) =>
    request<SearchResultDto[]>(`/search?q=${encodeURIComponent(q)}`),
};

export const auditApi = {
  list: (query?: Partial<AuditQuery>) => {
    const params = new URLSearchParams();
    if (query?.entityType) params.set('entityType', query.entityType);
    if (query?.entityId) params.set('entityId', query.entityId);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.action) params.set('action', query.action);
    if (query?.correlationId) params.set('correlationId', query.correlationId);
    if (query?.limit !== undefined) params.set('limit', String(query.limit));
    if (query?.offset !== undefined) params.set('offset', String(query.offset));
    const qs = params.toString();
    return request<AuditLogDto[]>(`/audit${qs ? `?${qs}` : ''}`);
  },
  /** Solo admin (403 para el resto). Siempre 200: el veredicto va en `integra`. */
  verifyIntegrity: () =>
    request<AuditIntegrityReportDto>('/audit/verify-integrity'),
};

/** URL del original (visor); la sirve la API en streaming. */
export function documentFileUrl(id: string): string {
  return `${API_URL}/documents/${id}/file`;
}

export function formatEur(value: number | null): string {
  if (value === null) return '—';
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  // Un instante (con hora) se muestra con su día de Madrid, no con el de UTC.
  const dia = iso.includes('T') ? hoyMadrid(new Date(iso)) : iso;
  const [y, m, d] = dia.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Exportaciones (CSV con `;` y BOM para Excel, o JSON). Descarga con el token
 * de la sesión y dispara el guardado en el navegador.
 */
export const exportsApi = {
  download: async (
    recurso: ExportRecurso,
    params: Record<string, string | undefined> = {},
    format: 'csv' | 'json' = 'csv',
  ): Promise<void> => {
    const qs = new URLSearchParams({ format });
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const session = readStoredSession();
    const res = await fetch(`${API_URL}/exports/${recurso}?${qs.toString()}`, {
      headers: session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {},
    });
    if (!res.ok) {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        // sin cuerpo JSON
      }
      throw errorDeRespuesta(res.status, body);
    }
    const nombre =
      /filename="([^"]+)"/.exec(
        res.headers.get('Content-Disposition') ?? '',
      )?.[1] ?? `${recurso}.${format}`;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    a.click();
    URL.revokeObjectURL(url);
  },
};

/** Certificaciones de subcontrata y retención de garantía. */
export const subcontratasApi = {
  obtenerEdt: (id: string) =>
    request<ExpedienteEdtSubcontrataDto>(
      `/subcontratas/certificaciones/${id}/edt`,
    ),
  asignarEdt: (
    id: string,
    datos: AsignarEdtSubcontrataInput,
    version: number,
    clave: string,
  ) =>
    request<ExpedienteEdtSubcontrataDto>(
      `/subcontratas/certificaciones/${id}/edt`,
      {
        method: 'PUT',
        body: JSON.stringify(datos),
        headers: {
          ...(expedienteEdtSubcontrataSchema.shape.version.safeParse(version)
            .success
            ? ifMatch(version)
            : {}),
          ...idempotencyKey(clave),
        },
      },
    ),
  avanceEdt: (obraId: string) =>
    request<AvanceEdtSubcontrataDto>(
      `/projects/${obraId}/avance-edt-subcontratas`,
    ),
  origenes: (id: string) =>
    request<OrigenMedicionDto[]>(
      `/subcontratas/contratos/${id}/origenes-medicion`,
    ),
  acopios: (id: string) =>
    request<AcopioSubcontrataDto[]>(`/subcontratas/contratos/${id}/acopios`),
  registrarAcopio: (id: string, input: AcopioSubcontrataInput, clave: string) =>
    request<AcopioSubcontrataDto>(
      `/subcontratas/contratos/${id}/acopios`,
      postCo(input, clave),
    ),
  anularAcopio: (
    contrato: string,
    id: string,
    motivo: string,
    version: number,
  ) =>
    request<AcopioSubcontrataDto>(
      `/subcontratas/contratos/${contrato}/acopios/${id}/anular`,
      postCo({ motivo }, nuevoUuid(), version),
    ),
  crearMedicion: (id: string, input: MedicionSubcontrataInput, clave: string) =>
    request<ExpedienteSubcontrataDto>(
      `/subcontratas/contratos/${id}/mediciones`,
      postCo(input, clave),
    ),
  medicion: (id: string) =>
    request<ExpedienteSubcontrataDto>(
      `/subcontratas/certificaciones/${id}/medicion`,
    ),
  contratos: (filtros: ContratosSubcontrataQuery = {}) => {
    const p = new URLSearchParams();
    if (filtros.proyectoId) p.set('proyectoId', filtros.proyectoId);
    if (filtros.proveedorId) p.set('proveedorId', filtros.proveedorId);
    const qs = p.toString();
    return request<ContratoSubcontrataResumenDto[]>(
      `/subcontratas/contratos${qs ? `?${qs}` : ''}`,
    );
  },
  certificaciones: (contratoId: string) =>
    request<CertSubcontrataDto[]>(
      `/subcontratas/contratos/${contratoId}/certificaciones`,
    ),
  /** `clave`: Idempotency-Key del intento; si falta se genera una nueva. */
  crear: (
    contratoId: string,
    input: CertSubcontrataCreateInput,
    clave?: string,
  ) =>
    request<CertSubcontrataDto>(
      `/subcontratas/contratos/${contratoId}/certificaciones`,
      {
        method: 'POST',
        headers: idempotencyKey(clave ?? nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
  editar: (id: string, input: CertSubcontrataUpdateInput, version: number) =>
    request<CertSubcontrataDto>(`/subcontratas/certificaciones/${id}`, {
      method: 'PATCH',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify(input),
    }),
  eliminar: (id: string, version: number) =>
    request<void>(`/subcontratas/certificaciones/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  aprobar: (id: string, version: number) =>
    request<CertSubcontrataDto>(`/subcontratas/certificaciones/${id}/aprobar`, {
      method: 'POST',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  pagar: (id: string, fechaPago: string, version: number) =>
    request<CertSubcontrataDto>(`/subcontratas/certificaciones/${id}/pagar`, {
      method: 'POST',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify({ fechaPago }),
    }),
  /**
   * Genera y aprueba la factura de compra del subcontratista desde una
   * certificación aprobada o pagada (If-Match de la certificación).
   */
  facturarCompra: (
    id: string,
    input: FacturarCertificacionMedidaInput,
    version: number,
    clave?: string,
  ) =>
    request<CertSubcontrataDto>(
      `/subcontratas/certificaciones/${id}/factura-compra`,
      {
        method: 'POST',
        headers: {
          ...ifMatch(version),
          ...idempotencyKey(clave ?? nuevoUuid()),
        },
        body: JSON.stringify(input),
      },
    ),
  anular: (id: string, motivo: string, version: number) =>
    request<CertSubcontrataDto>(`/subcontratas/certificaciones/${id}/anular`, {
      method: 'POST',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
      body: JSON.stringify({ motivo }),
    }),
  retenciones: (contratoId: string) =>
    request<RetencionGarantiaDto>(
      `/subcontratas/contratos/${contratoId}/retenciones`,
    ),
  devolverGarantia: (
    contratoId: string,
    input: DevolucionGarantiaCreateInput,
    clave?: string,
  ) =>
    request<RetencionGarantiaDto>(
      `/subcontratas/contratos/${contratoId}/devoluciones-garantia`,
      {
        method: 'POST',
        headers: idempotencyKey(clave ?? nuevoUuid()),
        body: JSON.stringify(input),
      },
    ),
};

/* ───────────────────────── Contabilidad general ───────────────────────── */

function qs(params: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function comparativa(
  informe: 'yoy' | 'pyg',
  filtros: ComparativaYoYQuery,
) {
  const q = comparativaYoYQuerySchema.parse(filtros);
  const datos = await request<unknown>(
    `/analisis-financiero/${informe}${qs(q)}`,
  );
  const r = comparativaYoYDtoSchema.safeParse(datos);
  if (!r.success) {
    throw new ApiError(
      'Respuesta de comparativa no válida',
      502,
      [],
      'INVALID_API_RESPONSE',
    );
  }
  return r.data;
}

export const analisisFinancieroApi = {
  yoy: (q: ComparativaYoYQuery) => comparativa('yoy', q),
  pyg: (q: ComparativaYoYQuery) => comparativa('pyg', q),
};

interface Lector<T> {
  safeParse(d: unknown): { success: true; data: T } | { success: false };
}
async function leer55<T>(dto: Lector<T>, ruta: string, init?: RequestInit) {
  const r = dto.safeParse(await request<unknown>(ruta, init));
  if (!r.success) {
    throw new ApiError(
      'La API devolvió una respuesta no válida',
      502,
      [],
      'INVALID_API_RESPONSE',
    );
  }
  return r.data;
}

/** Tramo 73.0 + 54.1: balance, patrimonio, flujos y sensibilidad. */
export const informesFinancierosApi = {
  balance: (q: InformeAFechaQuery) =>
    leer55(balanceDtoSchema, `/analisis-financiero/balance${qs(q)}`),
  patrimonio: (q: InformePeriodoQuery) =>
    leer55(patrimonioDtoSchema, `/analisis-financiero/patrimonio${qs(q)}`),
  flujos: (q: InformePeriodoQuery) =>
    leer55(flujosDtoSchema, `/analisis-financiero/flujos${qs(q)}`),
  sensibilidad: (q: InformeAFechaQuery) =>
    leer55(sensibilidadDtoSchema, `/analisis-financiero/sensibilidad${qs(q)}`),
};

/** Fase 55: liquidez, periodos medios, morosidad y pronto pago. */
export const liquidezApi = {
  ratios: (q: RatiosLiquidezQuery) =>
    leer55(ratiosLiquidezDtoSchema, `/analisis-financiero/ratios${qs(q)}`),
  periodos: (q: CicloCajaQuery) =>
    leer55(
      periodosMediosDtoSchema,
      `/analisis-financiero/periodos-medios${qs(q)}`,
    ),
  ciclo: (q: CicloCajaQuery) =>
    leer55(cicloCajaDtoSchema, `/analisis-financiero/ciclo-caja${qs(q)}`),
  morosidad: (q: MorosidadQuery) =>
    leer55(morosidadDtoSchema, `/analisis-financiero/morosidad${qs(q)}`),
  simular: (d: SimulacionProntoPagoInput) =>
    leer55(simulacionProntoPagoDtoSchema, '/pronto-pago/simular', {
      method: 'POST',
      body: JSON.stringify(d),
    }),
  ofertas: (q: OfertasProntoPagoQuery) =>
    leer55(ofertaProntoPagoDtoSchema.array(), `/pronto-pago/ofertas${qs(q)}`),
  crearOferta: (d: OfertaProntoPagoInput, clave: string) =>
    leer55(ofertaProntoPagoDtoSchema, '/pronto-pago/ofertas', {
      method: 'POST',
      body: JSON.stringify(d),
      headers: idempotencyKey(clave),
    }),
  decidirOferta: (
    id: string,
    d: DecisionOfertaInput,
    version: number,
    clave: string,
  ) =>
    leer55(ofertaProntoPagoDtoSchema, `/pronto-pago/ofertas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(d),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
};

const escritura56 = (
  clave: string,
  d: object = {},
  version?: number,
): RequestInit => ({
  body: JSON.stringify(d),
  headers: {
    ...(version === undefined ? {} : ifMatch(version)),
    ...idempotencyKey(clave),
  },
});
/** Fase 56: resultado recurrente, ajustes, devengos del mes y alertas. */
export const resultadoApi = {
  ebitda: (q: Periodo56Query) =>
    leer55(ebitdaDtoSchema, `/analisis-financiero/ebitda${qs(q)}`),
  umbral: (q: Periodo56Query) =>
    leer55(umbralDtoSchema, `/analisis-financiero/umbral${qs(q)}`),
  ajustes: (q: AjustesEbitdaQuery) =>
    leer55(
      ajustesEbitdaDtoSchema,
      `/analisis-financiero/ajustes-ebitda${qs(q)}`,
    ),
  proponerAjuste: (d: AjusteEbitdaInput, clave: string) =>
    leer55(ajusteEbitdaDtoSchema, '/analisis-financiero/ajustes-ebitda', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  decidirAjuste: (
    id: string,
    d: DecisionAjusteEbitdaInput,
    version: number,
    clave: string,
  ) =>
    leer55(ajusteEbitdaDtoSchema, `/analisis-financiero/ajustes-ebitda/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
  alertas: (ejercicio: number, mes: number) =>
    leer55(
      alertasCierreDtoSchema,
      `/cierre-mensual/alertas${qs({ ejercicio, mes })}`,
    ),
  metricas: (ejercicio: number) =>
    leer55(metricasCierreDtoSchema, `/cierre-mensual/metricas/${ejercicio}`),
  /** Nulo si nadie ha fijado los parámetros del ejercicio. */
  parametros: (ejercicio: number) =>
    leer55(
      parametrosDevengoDtoSchema,
      `/cierre-mensual/parametros-devengo/${ejercicio}`,
    ).catch((e: unknown) => {
      if (e instanceof ApiError && e.code === 'ACCRUAL_PARAMETERS_NOT_FOUND')
        return null;
      throw e;
    }),
  fijarParametros: (
    ejercicio: number,
    d: ParametrosDevengoInput,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(
      parametrosDevengoDtoSchema,
      `/cierre-mensual/parametros-devengo/${ejercicio}`,
      { ...escritura56(clave, d, version), method: 'PUT' },
    ),
  polizas: () =>
    leer55(polizaSeguroDtoSchema.array(), '/cierre-mensual/polizas-seguro'),
  crearPoliza: (d: PolizaSeguroInput, clave: string) =>
    leer55(polizaSeguroDtoSchema, '/cierre-mensual/polizas-seguro', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  anularPoliza: (id: string, motivo: string, version: number, clave: string) =>
    leer55(polizaSeguroDtoSchema, `/cierre-mensual/polizas-seguro/${id}`, {
      ...escritura56(clave, { estado: 'anulada', motivo }, version),
      method: 'PATCH',
    }),
  devengos: (ejercicio: number, mes: number) =>
    leer55(
      devengosMesDtoSchema,
      `/cierre-mensual/${ejercicio}/${mes}/devengos`,
    ),
  prepararDevengos: (ejercicio: number, mes: number, clave: string) =>
    leer55(
      preparacionDevengosDtoSchema,
      `/cierre-mensual/${ejercicio}/${mes}/devengos`,
      { ...escritura56(clave), method: 'POST' },
    ),
  decidirDevengos: (
    id: string,
    d: DecisionDevengoInput,
    version: number,
    clave: string,
  ) =>
    leer55(documentoDevengoDtoSchema, `/cierre-mensual/devengos/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
};

/** Fase 62: régimen, libros de IVA, modelos, retenciones, SII y conciliación. */
export const fiscalApi = {
  /** Nulo si nadie ha confirmado el régimen del ejercicio. */
  regimen: (ejercicio: number) =>
    leer55(regimenFiscalDtoSchema, `/fiscal/regimen/${ejercicio}`).catch(
      (e: unknown) => {
        if (e instanceof ApiError && e.code === 'TAX_REGIME_NOT_FOUND')
          return null;
        throw e;
      },
    ),
  fijarRegimen: (
    ejercicio: number,
    d: RegimenFiscalInput,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(regimenFiscalDtoSchema, `/fiscal/regimen/${ejercicio}`, {
      ...escritura56(clave, d, version),
      method: 'PUT',
    }),
  calendario: (ejercicio: number) =>
    leer55(calendarioFiscalDtoSchema, `/fiscal/calendario/${ejercicio}`),
  alertas: (ejercicio: number) =>
    leer55(alertasFiscalesDtoSchema, `/fiscal/alertas${qs({ ejercicio })}`),
  libros: (q: LibroIvaQuery) =>
    leer55(librosIvaDtoSchema, `/fiscal/iva/libros${qs(q)}`),
  factura: (id: string) =>
    leer55(facturaFiscalDtoSchema, `/fiscal/facturas/${id}`),
  guardarFactura: (
    id: string,
    d: DatosFiscalesFacturaInput,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(facturaFiscalDtoSchema, `/fiscal/facturas/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PUT',
    }),
  retenciones: (ejercicio: number) =>
    leer55(retencionesIrpfDtoSchema, `/fiscal/retenciones${qs({ ejercicio })}`),
  crearRetencion: (d: RetencionIrpfInput, clave: string) =>
    leer55(retencionIrpfDtoSchema, '/fiscal/retenciones', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  anularRetencion: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    leer55(retencionIrpfDtoSchema, `/fiscal/retenciones/${id}`, {
      ...escritura56(clave, { motivo }, version),
      method: 'PATCH',
    }),
  sii: (periodo: string) =>
    leer55(estadoSiiDtoSchema, `/fiscal/sii/estado${qs({ periodo })}`),
  conciliacion: (periodo: string) =>
    leer55(
      conciliacionFiscalDtoSchema,
      `/fiscal/conciliacion${qs({ periodo })}`,
    ),
  modelo: (modelo: ModeloFiscal, periodo: string, devolucion: boolean) =>
    leer55(
      modeloFiscalDtoSchema,
      `/fiscal/modelos/${modelo}/${periodo}${qs({ devolucion: String(devolucion) })}`,
    ),
  /** Contenido congelado al cerrar, no un cálculo nuevo. */
  declaracion: async (id: string) =>
    leerCongelada(
      await leer55(
        declaracionCongeladaDtoSchema,
        `/fiscal/declaraciones/${id}`,
      ),
    ),
  paso: (
    modelo: ModeloFiscal,
    periodo: string,
    paso: 'cerrar' | 'presentado' | 'reabrir' | 'pago',
    d: object,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(
      declaracionFiscalDtoSchema,
      `/fiscal/modelos/${modelo}/${periodo}/${paso}`,
      { ...escritura56(clave, d, version), method: 'POST' },
    ),
};

export type PasoSociedades = 'cerrar' | 'presentado' | 'reabrir' | 'pago';
/** Fase 63: umbrales legales, cifras que los deciden y calendario societario. */
export const cumplimientoLegalApi = {
  alertas: (ejercicio: number) =>
    leer55(
      alertasCumplimientoDtoSchema,
      `/cumplimiento/umbrales/alertas${qs({ ejercicio })}`,
    ),
  situacion: (ejercicio: number) =>
    leer55(
      situacionUmbralesDtoSchema,
      `/cumplimiento/umbrales${qs({ ejercicio })}`,
    ),
  catalogo: (ejercicio: number) =>
    leer55(
      catalogoUmbralesDtoSchema,
      `/cumplimiento/umbrales/catalogo${qs({ ejercicio })}`,
    ),
  fijarUmbral: (
    ejercicio: number,
    codigo: CodigoUmbral,
    d: UmbralLegalInput,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(
      umbralLegalDtoSchema,
      `/cumplimiento/umbrales/${ejercicio}/${codigo}`,
      { ...escritura56(clave, d, version), method: 'PUT' },
    ),
  evaluaciones: (ejercicio: number) =>
    leer55(
      evaluacionesUmbralesDtoSchema,
      `/cumplimiento/evaluaciones${qs({ ejercicio })}`,
    ),
  proponerEvaluacion: (d: EvaluacionUmbralesInput, clave: string) =>
    leer55(evaluacionUmbralesDtoSchema, '/cumplimiento/evaluaciones', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  decidirEvaluacion: (
    id: string,
    d: DecidirEvaluacionInput,
    version: number,
    clave: string,
  ) =>
    leer55(evaluacionUmbralesDtoSchema, `/cumplimiento/evaluaciones/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
  /** Por el año en que vencen. */
  calendario: (anio: number) =>
    leer55(
      calendarioSocietarioDtoSchema,
      `/cumplimiento/calendario${qs({ anio })}`,
    ),
  responsables: () =>
    leer55(responsablesCumplimientoDtoSchema, '/cumplimiento/responsables'),
  generarCalendario: (
    ejercicio: number,
    d: GenerarCalendarioInput,
    clave: string,
  ) =>
    leer55(
      calendarioGeneradoDtoSchema,
      `/cumplimiento/calendario/${ejercicio}`,
      { ...escritura56(clave, d), method: 'POST' },
    ),
  editarObligacion: (
    id: string,
    d: EditarObligacionInput,
    version: number,
    clave: string,
  ) =>
    leer55(obligacionDtoSchema, `/cumplimiento/obligaciones/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
  aportarEvidencia: (
    id: string,
    d: EvidenciaObligacionInput,
    version: number,
    clave: string,
  ) =>
    leer55(obligacionDtoSchema, `/cumplimiento/obligaciones/${id}/evidencia`, {
      ...escritura56(clave, d, version),
      method: 'POST',
    }),
  decidirObligacion: (
    id: string,
    accion: 'reabrir' | 'no-aplica',
    motivo: string,
    version: number,
    clave: string,
  ) =>
    leer55(obligacionDtoSchema, `/cumplimiento/obligaciones/${id}/${accion}`, {
      ...escritura56(clave, { motivo }, version),
      method: 'POST',
    }),
};

/** Fase 64: cuentas anuales formuladas, su firma y su depósito. */
export const cuentasAnualesApi = {
  consultar: (ejercicio: number) =>
    leer55(cuentasFormuladasDtoSchema, `/cuentas-anuales/${ejercicio}`),
  deposito: (ejercicio: number) =>
    leer55(depositoCuentasDtoSchema, `/cuentas-anuales/${ejercicio}/deposito`),
  transicion: (ejercicio: number) =>
    leer55(
      transicionLibroDtoSchema,
      `/cuentas-anuales/${ejercicio}/transicion`,
    ),
  abrir: (ejercicio: number, d: AbrirCuentasInput, clave: string) =>
    leer55(cuentaAnualDtoSchema, `/cuentas-anuales/${ejercicio}`, {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  editarNota: (
    ejercicio: number,
    codigo: CodigoNota,
    texto: string,
    version: number,
    clave: string,
  ) =>
    leer55(
      notaEditadaDtoSchema,
      `/cuentas-anuales/${ejercicio}/notas/${codigo}`,
      { ...escritura56(clave, { texto }, version), method: 'PUT' },
    ),
  avanzar: (
    ejercicio: number,
    { accion, ...d }: PasoCuentas,
    version: number,
    clave: string,
  ) =>
    leer55(cuentaAnualDtoSchema, `/cuentas-anuales/${ejercicio}/${accion}`, {
      ...escritura56(clave, d, version),
      method: 'POST',
    }),
  firmas: () =>
    request<SignatureRequestDto[]>(
      '/e-signature/requests?entityTipo=cuentas_anuales',
    ),
  pedirFirma: (d: SignatureRequestCreateInput, clave: string) =>
    request<SignatureRequestDto>('/e-signature/requests', {
      ...escritura56(clave, d),
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  firmar: (id: string, firmanteId: string, firmaData: string) =>
    request<SignatureRequestDto>(
      `/e-signature/requests/${id}/firmantes/${firmanteId}/firmar`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        body: JSON.stringify({ firmaData }),
      },
    ),
};
export type PasoCuentas =
  | ({ accion: 'descartar' } & Motivo64Input)
  | ({ accion: 'formular' } & FormularCuentasInput)
  | ({ accion: 'aprobar' } & AprobarCuentasInput)
  | ({ accion: 'depositar' } & DepositarCuentasInput);

/** Fase 64: lo que pide el auditor, confirmaciones, muestras y ajustes. */
export const auditoriaExternaApi = {
  misEjercicios: () =>
    leer55(ejerciciosAuditorDtoSchema, '/auditoria-externa/ejercicios'),
  solicitudes: (ejercicio: number) =>
    leer55(
      solicitudesAuditoriaDtoSchema,
      `/auditoria-externa/solicitudes${qs({ ejercicio })}`,
    ),
  entrega: (id: string) =>
    leer55(
      entregaAuditoriaDtoSchema,
      `/auditoria-externa/solicitudes/${id}/entrega`,
    ),
  /** El documento con el que se respondió a una solicitud. */
  documento: async (id: string) => {
    const token = readStoredSession()?.accessToken;
    const r = await fetch(
      `${API_URL}/auditoria-externa/solicitudes/${id}/documento`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!r.ok)
      throw errorDeRespuesta(r.status, await r.json().catch(() => null));
    const nombre = /filename\*=UTF-8''([^;]+)/.exec(
      r.headers.get('Content-Disposition') ?? '',
    )?.[1];
    return {
      nombre: nombre ? decodeURIComponent(nombre) : 'documento',
      contenido: await r.blob(),
    };
  },
  crearSolicitud: (d: CrearSolicitudAuditoriaInput, clave: string) =>
    leer55(solicitudAuditoriaDtoSchema, '/auditoria-externa/solicitudes', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  entregar: (
    id: string,
    d: EntregarSolicitudInput,
    version: number,
    clave: string,
  ) =>
    leer55(
      solicitudAuditoriaDtoSchema,
      `/auditoria-externa/solicitudes/${id}/entregar`,
      { ...escritura56(clave, d, version), method: 'POST' },
    ),
  resolver: (
    id: string,
    d: ResolverSolicitudInput,
    version: number,
    clave: string,
  ) =>
    leer55(
      solicitudAuditoriaDtoSchema,
      `/auditoria-externa/solicitudes/${id}`,
      { ...escritura56(clave, d, version), method: 'PATCH' },
    ),
  muestra: (q: MuestraAuditoriaQuery) =>
    leer55(muestraAuditoriaDtoSchema, `/auditoria-externa/muestra${qs(q)}`),
  confirmaciones: (ejercicio: number) =>
    leer55(
      confirmacionesSaldoDtoSchema,
      `/auditoria-externa/confirmaciones${qs({ ejercicio })}`,
    ),
  crearConfirmacion: (d: CrearConfirmacionInput, clave: string) =>
    leer55(confirmacionSaldoDtoSchema, '/auditoria-externa/confirmaciones', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  avanzarConfirmacion: (
    id: string,
    d: AvanzarConfirmacionInput,
    version: number,
    clave: string,
  ) =>
    leer55(
      confirmacionSaldoDtoSchema,
      `/auditoria-externa/confirmaciones/${id}`,
      { ...escritura56(clave, d, version), method: 'PATCH' },
    ),
  ajustes: (ejercicio: number) =>
    leer55(
      ajustesAuditoriaDtoSchema,
      `/auditoria-externa/ajustes${qs({ ejercicio })}`,
    ),
  proponerAjuste: (d: CrearAjusteAuditoriaInput, clave: string) =>
    leer55(ajusteAuditoriaDtoSchema, '/auditoria-externa/ajustes', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  decidirAjuste: (
    id: string,
    d: DecidirAjusteAuditoriaInput,
    version: number,
    clave: string,
  ) =>
    leer55(ajusteAuditoriaDtoSchema, `/auditoria-externa/ajustes/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
  accesos: () => leer55(accesosAuditorDtoSchema, '/auditoria-externa/accesos'),
  darAcceso: (d: CrearAccesoAuditorInput, clave: string) =>
    leer55(accesoAuditorDtoSchema, '/auditoria-externa/accesos', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  revocarAcceso: (id: string, motivo: string, version: number, clave: string) =>
    leer55(accesoAuditorDtoSchema, `/auditoria-externa/accesos/${id}/revocar`, {
      ...escritura56(clave, { motivo }, version),
      method: 'POST',
    }),
};

/** Fase 60: operaciones vinculadas y socio único. */
const enviar60 = <T>(
  dto: Lector<T>,
  method: 'POST' | 'PUT' | 'PATCH',
  ruta: string,
  clave: string,
  d: object,
  version?: number,
) =>
  leer55(dto, `/vinculadas/${ruta}`, {
    ...escritura56(clave, d, version),
    method,
  });
export const vinculadasApi = {
  partes: () => leer55(partesVinculadasDtoSchema, '/vinculadas/partes'),
  crearParte: (d: CrearParteVinculadaInput, clave: string) =>
    enviar60(parteVinculadaDtoSchema, 'POST', 'partes', clave, d),
  cerrarParte: (
    id: string,
    d: CerrarParteVinculadaInput,
    version: number,
    clave: string,
  ) =>
    enviar60(
      parteVinculadaDtoSchema,
      'PATCH',
      `partes/${id}`,
      clave,
      d,
      version,
    ),
  marcarCuenta: (d: MarcarCuentaVinculadaInput, clave: string) =>
    enviar60(cuentaVinculadaDtoSchema, 'POST', 'cuentas', clave, d),
  retirarCuenta: (id: string, motivo: string, version: number, clave: string) =>
    enviar60(
      cuentaVinculadaDtoSchema,
      'PATCH',
      `cuentas/${id}`,
      clave,
      { motivo },
      version,
    ),
  operaciones: (q: OperacionesVinculadasQuery) =>
    leer55(operacionesVinculadasDtoSchema, `/vinculadas/operaciones${qs(q)}`),
  crearOperacion: (d: CrearOperacionVinculadaInput, clave: string) =>
    enviar60(operacionVinculadaDtoSchema, 'POST', 'operaciones', clave, d),
  /** Sin versión la primera vez que se corrige ese documento. */
  clasificar: (
    d: ClasificarOperacionVinculadaInput,
    version: number | null,
    clave: string,
  ) =>
    enviar60(
      operacionVinculadaDtoSchema,
      'PUT',
      'operaciones/clasificacion',
      clave,
      d,
      version ?? undefined,
    ),
  anularOperacion: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    enviar60(
      operacionVinculadaDtoSchema,
      'PATCH',
      `operaciones/${id}`,
      clave,
      { motivo },
      version,
    ),
  resumen: (ejercicio: number) =>
    leer55(
      resumenVinculadasDtoSchema,
      `/vinculadas/resumen${qs({ ejercicio })}`,
    ),
  cuadre: (ejercicio: number, grupoId: string) =>
    leer55(
      cuadreVinculadasDtoSchema,
      `/vinculadas/cuadre${qs({ ejercicio, grupoId })}`,
    ),
  limites: (ejercicio: number) =>
    leer55(
      limitesVinculadasDtoSchema,
      `/vinculadas/limites${qs({ ejercicio })}`,
    ),
  fijarLimite: (
    d: FijarLimiteVinculadasInput,
    version: number | undefined,
    clave: string,
  ) => enviar60(limiteVinculadasDtoSchema, 'PUT', 'limites', clave, d, version),
  expedientes: (ejercicio: number) =>
    leer55(
      expedientesValorDtoSchema,
      `/vinculadas/expedientes${qs({ ejercicio })}`,
    ),
  crearExpediente: (d: CrearExpedienteValorInput, clave: string) =>
    enviar60(expedienteValorDtoSchema, 'POST', 'expedientes', clave, d),
  decidirExpediente: (
    id: string,
    d: DecidirExpedienteValorInput,
    version: number,
    clave: string,
  ) =>
    enviar60(
      expedienteValorDtoSchema,
      'PATCH',
      `expedientes/${id}`,
      clave,
      d,
      version,
    ),
  libro: () => leer55(libroContratosDtoSchema, '/vinculadas/libro-contratos'),
  crearContrato: (d: CrearContratoSocioInput, clave: string) =>
    enviar60(contratoSocioDtoSchema, 'POST', 'libro-contratos', clave, d),
  decidirContrato: (
    id: string,
    d: DecidirContratoSocioInput,
    version: number,
    clave: string,
  ) =>
    enviar60(
      contratoSocioDtoSchema,
      'PATCH',
      `libro-contratos/${id}`,
      clave,
      d,
      version,
    ),
  intereses: (ejercicio: number) =>
    leer55(
      interesesVinculadosDtoSchema,
      `/vinculadas/intereses${qs({ ejercicio })}`,
    ),
  proponerIntereses: (d: ProponerInteresesInput, clave: string) =>
    enviar60(interesVinculadoDtoSchema, 'POST', 'intereses', clave, d),
  decidirIntereses: (
    id: string,
    d: DecidirInteresesInput,
    version: number,
    clave: string,
  ) =>
    enviar60(
      interesVinculadoDtoSchema,
      'PATCH',
      `intereses/${id}`,
      clave,
      d,
      version,
    ),
};

/** Fase 65: rentabilidad integral por obra, comité mensual y cierre. */
const enviar65 = <T>(
  dto: Lector<T>,
  method: 'POST' | 'PUT',
  ruta: string,
  clave: string,
  d: object = {},
  version?: number,
) =>
  leer55(dto, `/obras/${ruta}`, {
    ...escritura56(clave, d, version),
    method,
  });
const deMes = (periodo?: string) => qs({ periodo });
export const economiaObraApi = {
  ficha: (projectId: string, periodo?: string) =>
    leer55(
      economiaObraDtoSchema,
      `/obras/${projectId}/economia${deMes(periodo)}`,
    ),
  cartera: (periodo?: string) =>
    leer55(carteraObrasDtoSchema, `/obras/economia/cartera${deMes(periodo)}`),
  rentabilidad: (periodo?: string) =>
    leer55(
      rentabilidadObrasDtoSchema,
      `/obras/economia/rentabilidad${deMes(periodo)}`,
    ),
  riesgos: (q: RiesgosObraQuery = {}) =>
    leer55(riesgoObraDtoSchema.array(), `/obras/economia/riesgos${qs(q)}`),
  comite: (periodo: string) =>
    leer55(comiteObrasDtoSchema, `/obras/economia/comite/${periodo}`),
  cierre: (projectId: string) =>
    leer55(
      cierreOPropuestaObraDtoSchema,
      `/obras/${projectId}/economia/cierre`,
    ),
  /** Sin versión, la primera vez. */
  fijarPerfil: (
    projectId: string,
    d: PerfilEconomicoObraInput,
    version: number | undefined,
    clave: string,
  ) =>
    enviar65(
      perfilEconomicoObraDtoSchema,
      'PUT',
      `${projectId}/economia/perfil`,
      clave,
      d,
      version,
    ),
  evaluarRiesgos: (clave: string) =>
    enviar65(
      evaluacionRiesgosObraDtoSchema,
      'POST',
      'economia/riesgos/evaluar',
      clave,
    ),
  reconocerRiesgo: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    enviar65(
      riesgoObraDtoSchema,
      'POST',
      `economia/riesgos/${id}/reconocer`,
      clave,
      { motivo },
      version,
    ),
  comentar: (
    projectId: string,
    periodo: string,
    comentario: string,
    version: number | undefined,
    clave: string,
  ) =>
    enviar65(
      comentarioComiteDtoSchema,
      'PUT',
      `${projectId}/economia/comite/${periodo}/comentario`,
      clave,
      { comentario },
      version,
    ),
  congelarComite: (periodo: string, clave: string) =>
    enviar65(
      congelacionComiteDtoSchema,
      'POST',
      `economia/comite/${periodo}`,
      clave,
    ),
  guardarCierre: (
    projectId: string,
    lecciones: string,
    version: number | undefined,
    clave: string,
  ) =>
    enviar65(
      cierreObraDtoSchema,
      'PUT',
      `${projectId}/economia/cierre`,
      clave,
      { lecciones },
      version,
    ),
  aprobarCierre: (projectId: string, version: number, clave: string) =>
    enviar65(
      cierreObraDtoSchema,
      'POST',
      `${projectId}/economia/cierre/aprobar`,
      clave,
      {},
      version,
    ),
};

/** Fase 57: Impuesto sobre Sociedades, modelos 200 y 202 y simulador. */
export const sociedadesApi = {
  estado: (ejercicio: number) =>
    leer55(estadoSociedadesDtoSchema, `/fiscal/${ejercicio}/sociedades`),
  /** Nulo si nadie ha fijado los parámetros del ejercicio. */
  parametros: (ejercicio: number) =>
    leer55(
      parametrosSociedadesDtoSchema,
      `/fiscal/parametros/${ejercicio}`,
    ).catch((e: unknown) => {
      if (e instanceof ApiError && e.code === 'TAX_PARAMETERS_NOT_FOUND')
        return null;
      throw e;
    }),
  fijarParametros: (
    ejercicio: number,
    d: ParametrosSociedadesInput,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(parametrosSociedadesDtoSchema, `/fiscal/parametros/${ejercicio}`, {
      ...escritura56(clave, d, version),
      method: 'PUT',
    }),
  ajustes: (ejercicio: number) =>
    leer55(ajustesFiscalesDtoSchema, `/fiscal/ajustes${qs({ ejercicio })}`),
  crearAjuste: (d: AjusteFiscalInput, clave: string) =>
    leer55(ajusteFiscalDtoSchema, '/fiscal/ajustes', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  decidirAjuste: (
    id: string,
    d: DecidirAjusteFiscalInput,
    version: number,
    clave: string,
  ) =>
    leer55(ajusteFiscalDtoSchema, `/fiscal/ajustes/${id}`, {
      ...escritura56(clave, d, version),
      method: 'PATCH',
    }),
  reservas: () => leer55(saldosFiscalesDtoSchema, '/fiscal/reservas'),
  crearReserva: (d: SaldoFiscalInput, clave: string) =>
    leer55(saldoFiscalDtoSchema, '/fiscal/reservas', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  anularReserva: (id: string, motivo: string, version: number, clave: string) =>
    leer55(saldoFiscalDtoSchema, `/fiscal/reservas/${id}`, {
      ...escritura56(clave, { motivo }, version),
      method: 'PATCH',
    }),
  conciliacion: (ejercicio: number, mes: number) =>
    leer55(
      conciliacionSociedadesDtoSchema,
      `/fiscal/${ejercicio}/conciliacion${qs({ mes })}`,
    ),
  modelo200: (ejercicio: number, d: Omit<Cerrar200Input, 'huella'>) =>
    leer55(
      modelo200DtoSchema,
      `/fiscal/${ejercicio}/modelo-200${qs({ ...d, activarCreditos: String(d.activarCreditos) })}`,
    ),
  fraccionados: (ejercicio: number) =>
    leer55(
      pagosFraccionadosDtoSchema,
      `/fiscal/${ejercicio}/pagos-fraccionados`,
    ),
  simular: (d: SimuladorSociedadesInput) =>
    leer55(simulacionSociedadesDtoSchema, '/fiscal/simulador', {
      method: 'POST',
      body: JSON.stringify(d),
    }),
  /** Periodo nulo en el 200. */
  paso: (
    ejercicio: number,
    periodo: PeriodoFraccionado | null,
    paso: PasoSociedades,
    d: object,
    version: number | undefined,
    clave: string,
  ) =>
    leer55(
      modeloSociedadesDtoSchema,
      `/fiscal/${ejercicio}/${periodo === null ? 'modelo-200' : `pagos-fraccionados/${periodo}`}/${paso}`,
      { ...escritura56(clave, d, version), method: 'POST' },
    ),
};

export const contabilidadApi = {
  cuentas: (q?: string, imputables?: boolean) =>
    request<CuentaContableDto[]>(
      `/contabilidad/cuentas${qs({ q, imputables: imputables ? 'true' : undefined })}`,
    ),
  inicializarPlan: () =>
    request<{ creadas: number }>('/contabilidad/cuentas/inicializar', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  asientos: (f: {
    desde?: string;
    hasta?: string;
    origen?: string;
    limit?: number;
    offset?: number;
  }) =>
    request<{ items: AsientoDto[]; total: number }>(
      `/contabilidad/asientos${qs(f)}`,
    ),
  crearAsiento: (input: AsientoCreateInput, clave: string) =>
    request<AsientoDto>('/contabilidad/asientos', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  anularAsiento: (id: string, version: number, motivo: string) =>
    request<AsientoDto>(`/contabilidad/asientos/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  contabilizarPendientes: () =>
    request<ResultadoInterfazDto>('/contabilidad/interfaz/contabilizar', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
    }),
  mayor: (
    cuenta: string,
    desde?: string,
    hasta?: string,
    sin: { sinCierre?: 'true'; sinApertura?: 'true' } = {},
  ) =>
    request<LibroMayorDto>(
      `/contabilidad/mayor/${encodeURIComponent(cuenta)}${qs({ desde, hasta, ...sin })}`,
    ),
  sumasSaldos: (desde?: string, hasta?: string) =>
    request<SumasSaldosDto>(
      `/contabilidad/sumas-saldos${qs({ desde, hasta })}`,
    ),
  periodos: (ejercicio: number) =>
    request<PeriodoContableDto[]>(`/contabilidad/periodos/${ejercicio}`),
  /**
   * Cierre técnico. `bypass` solo para forzarlo en modo estricto (admin).
   * Reabrir va por `cierreMensualApi.reabrir` (motivo, If-Match y SoD).
   */
  cambiarPeriodo: (
    ejercicio: number,
    mes: number,
    accion: 'cerrar',
    bypass?: { forzar: true; motivo: string },
  ) =>
    request<PeriodoContableDto>(
      `/contabilidad/periodos/${ejercicio}/${mes}/${accion}`,
      {
        method: 'POST',
        headers: idempotencyKey(nuevoUuid()),
        ...(bypass && { body: JSON.stringify(bypass) }),
      },
    ),
};

export const pgcApi = {
  catalogo: () => request<CuentaPgcDto[]>('/contabilidad/pgc'),
  inicializar: (plantilla: PlantillaPgc53, clave: string) =>
    request<{ creadas: number; plantilla: PlantillaPgc53 }>(
      '/contabilidad/pgc/inicializar',
      {
        method: 'POST',
        headers: idempotencyKey(clave),
        body: JSON.stringify(plantillaPgc53Schema.parse({ plantilla })),
      },
    ),
  historial: (id: string) =>
    request<VersionCuentaPgcDto[]>(`/contabilidad/pgc/cuentas/${id}/historial`),
  atributos: (
    id: string,
    version: number,
    datos: CuentaAtributos53Input,
    clave: string,
  ) =>
    request<{ id: string; version: number }>(
      `/contabilidad/pgc/cuentas/${id}`,
      {
        method: 'PATCH',
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
        body: JSON.stringify(cuentaAtributos53Schema.parse(datos)),
      },
    ),
  desglose: (ejercicio: number, mes: number) =>
    request<Desglose629Dto>(
      `/contabilidad/pgc/629${qs(periodo629Schema.parse({ ejercicio, mes }))}`,
    ),
  mapeos: () => request<MapeoCuentaDto[]>('/contabilidad/mapeos'),
  guardarMapeo: (
    datos: MapeoCuentaInput,
    clave: string,
    actual?: MapeoCuentaDto,
  ) =>
    request<MapeoCuentaInput & { id: string; version: number }>(
      actual ? `/contabilidad/mapeos/${actual.id}` : '/contabilidad/mapeos',
      {
        method: actual ? 'PUT' : 'POST',
        headers: { ...siVersion(actual?.version), ...idempotencyKey(clave) },
        body: JSON.stringify(mapeoCuentaSchema.parse(datos)),
      },
    ),
  importaciones: () =>
    request<ResumenImportacionDto[]>('/contabilidad/importaciones'),
  detalle: (id: string) =>
    request<DetalleImportacionDto>(`/contabilidad/importaciones/${id}`),
  simular: (entrada: ImportacionHistoricaInput) =>
    request<PrevisualizacionImportacionDto>('/contabilidad/importaciones', {
      method: 'POST',
      body: JSON.stringify(
        importacionHistoricaSchema.parse({ ...entrada, dryRun: true }),
      ),
    }),
  preparar: (entrada: ImportacionHistoricaInput, clave: string) =>
    request<PrevisualizacionImportacionDto>('/contabilidad/importaciones', {
      method: 'POST',
      headers: idempotencyKey(clave),
      body: JSON.stringify(
        importacionHistoricaSchema.parse({ ...entrada, dryRun: false }),
      ),
    }),
  confirmar: (
    id: string,
    version: number,
    huellaRevision: string,
    clave: string,
  ) =>
    request<
      Pick<
        ResumenImportacionDto,
        'id' | 'estado' | 'version' | 'asientoId' | 'hash'
      >
    >(`/contabilidad/importaciones/${id}/confirmar`, {
      method: 'POST',
      headers: { ...siVersion(version), ...idempotencyKey(clave) },
      body: JSON.stringify(
        confirmarImportacionSchema.parse({ huellaRevision }),
      ),
    }),
  conciliacion: (id: string) =>
    request<ConciliacionImportacionDto>(
      `/contabilidad/importaciones/${id}/conciliacion`,
    ),
};

export const librosOficialesApi = {
  saldos: (ejercicio: number, mes?: number) =>
    request<SaldoMensualDto[]>(`/contabilidad/saldos${qs({ ejercicio, mes })}`),
  verificarSaldos: (ejercicio: number) =>
    request<VerificacionSaldosDto>('/contabilidad/saldos/verificar', {
      method: 'POST',
      body: JSON.stringify({ ejercicio }),
      headers: idempotencyKey(nuevoUuid()),
    }),
  correlatividad: (ejercicio: number) =>
    request<CorrelatividadDto>(
      `/contabilidad/correlatividad${qs({ ejercicio })}`,
    ),
  listar: (ejercicio: number) =>
    request<LibroOficialDto[]>(`/contabilidad/libros${qs({ ejercicio })}`),
  obtener: (id: string) =>
    request<LibroOficialDto>(`/contabilidad/libros/${id}`),
  generar: (input: LibroOficialGenerarInput) =>
    request<LibroOficialDto>('/contabilidad/libros', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(nuevoUuid()),
    }),
  integridad: (id: string) =>
    request<IntegridadLibroDto>(`/contabilidad/libros/${id}/integridad`),
  cambiarEstado: (
    id: string,
    version: number,
    input: LibroOficialEstadoInput,
  ) =>
    request<LibroOficialDto>(`/contabilidad/libros/${id}/estado`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

export async function descargarLibroOficial(
  id: string,
  formato: 'txt' | 'pdf' | 'rtf',
) {
  const session = readStoredSession();
  const res = await fetch(
    `${API_URL}/contabilidad/libros/${id}/exportar?formato=${formato}`,
    {
      headers: session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {},
    },
  );
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* sin cuerpo JSON */
    }
    throw errorDeRespuesta(res.status, body);
  }
  const nombre =
    /filename="([^"]+)"/.exec(
      res.headers.get('Content-Disposition') ?? '',
    )?.[1] ?? `libro.${formato}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
  return res.headers.get('X-Content-SHA256');
}

/* ───────────────────────── Activos fijos ───────────────────────── */

export const activosApi = {
  listar: (f: { estado?: string; categoria?: string; q?: string } = {}) =>
    request<ActivoDto[]>(`/activos${qs(f)}`),
  detalle: (id: string) => request<ActivoDetalleDto>(`/activos/${id}`),
  crear: (input: ActivoCreateInput, clave: string) =>
    request<ActivoDetalleDto>('/activos', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  amortizar: (hasta: string) =>
    request<ResultadoAmortizacionDto>('/activos/amortizar', {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify({ hasta }),
    }),
  baja: (id: string, input: ActivoBajaInput, version: number, clave: string) =>
    request<ActivoDetalleDto>(`/activos/${id}/baja`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
};

/* ───────────────────────── Almacén y stock ───────────────────────── */

const postJson = (body: unknown, clave: string, version?: number) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: {
    ...idempotencyKey(clave),
    ...(version !== undefined ? ifMatch(version) : {}),
  },
});

/** `If-Match` solo con una versión entera positiva. */
const siVersion = (version: number | undefined): Record<string, string> =>
  version !== undefined && Number.isInteger(version) && version > 0
    ? ifMatch(version)
    : {};

/** Cartera de clientes y proveedores (subledgers AR/AP). */
export const carteraApi = {
  /** Retenciones 4301 / 4001 con su estado (Fase 12). */
  retenciones: (tipo: TipoCartera, fecha?: string) =>
    request<RetencionesCarteraDto>(
      `/cartera/retenciones${qs({ tipo, fecha })}`,
    ),
  /** Conciliación auxiliar ↔ mayor por tercero y factura (Fase 12). */
  conciliacionDocumentos: (
    tipo: TipoCartera,
    fecha?: string,
    contactId?: string,
  ) =>
    request<ConciliacionDocumentosDto>(
      `/cartera/conciliacion/documentos${qs({ tipo, fecha, contactId })}`,
    ),
  partidas: (q: {
    tipo: TipoCartera;
    fecha?: string;
    contactId?: string;
    soloVencidas?: boolean;
  }) =>
    request<PartidasCarteraDto>(
      `/cartera/partidas${qs({
        tipo: q.tipo,
        fecha: q.fecha,
        contactId: q.contactId,
        soloVencidas: q.soloVencidas ? 'true' : undefined,
      })}`,
    ),
  antiguedad: (tipo: TipoCartera, fecha?: string) =>
    request<AntiguedadDto>(`/cartera/antiguedad${qs({ tipo, fecha })}`),
  conciliacion: (tipo: TipoCartera, fecha?: string) =>
    request<ConciliacionCarteraDto>(
      `/cartera/conciliacion${qs({ tipo, fecha })}`,
    ),
  anticipos: (tipo?: TipoCartera) =>
    request<AnticipoDto[]>(`/cartera/anticipos${qs({ tipo })}`),
  crearAnticipo: (input: AnticipoCreateInput, clave: string) =>
    request<AnticipoDto>('/cartera/anticipos', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  aplicarAnticipo: (
    id: string,
    input: AnticipoAplicarInput,
    version: number,
    clave: string,
  ) =>
    request<AnticipoDto>(`/cartera/anticipos/${id}/aplicar`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  desaplicarAnticipo: (id: string, motivo: string, version: number) =>
    request<AnticipoDto>(`/cartera/anticipos/${id}/desaplicar`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  anularAnticipo: (id: string, motivo: string, version: number) =>
    request<AnticipoDto>(`/cartera/anticipos/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  compensaciones: () => request<CompensacionDto[]>('/cartera/compensaciones'),
  crearCompensacion: (input: CompensacionCreateInput, clave: string) =>
    request<CompensacionDto>('/cartera/compensaciones', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  anularCompensacion: (id: string, motivo: string, version: number) =>
    request<CompensacionDto>(`/cartera/compensaciones/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

/** Procure-to-Pay: solicitudes, peticiones de ofertas, pedidos, recepciones y cuadre. */
export const comprasApi = {
  recibirEnObra: async (
    id: string,
    datos: RecepcionObraInput,
    version: number,
    clave: string,
  ) =>
    recepcionObraDtoSchema.parse(
      await request<unknown>(`/compras/pedidos/${id}/recepciones-obra`, {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: {
          ...(versionValida(version) ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      }),
    ),
  solicitudes: (projectId?: string) =>
    request<SolicitudCompraDto[]>(`/compras/solicitudes${qs({ projectId })}`),
  crearSolicitud: (input: SolicitudCompraCreateInput, clave: string) =>
    request<SolicitudCompraDto>('/compras/solicitudes', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  accionSolicitud: (
    id: string,
    accion: 'enviar' | 'aprobar' | 'rechazar',
    version: number,
    motivo?: string,
  ) =>
    request<SolicitudCompraDto>(`/compras/solicitudes/${id}/${accion}`, {
      method: 'POST',
      body: JSON.stringify(accion === 'rechazar' ? { motivo } : {}),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  aPedido: (
    id: string,
    input: ConvertirEnPedidoInput,
    version: number,
    clave: string,
  ) =>
    request<PedidoCompraDetalleDto>(`/compras/solicitudes/${id}/pedido`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  aPeticion: (
    id: string,
    input: ConvertirEnPeticionInput,
    version: number,
    clave: string,
  ) =>
    request<PeticionOfertaDto>(`/compras/solicitudes/${id}/peticion`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  peticiones: () => request<PeticionOfertaDto[]>('/compras/peticiones'),
  registrarOferta: (id: string, input: OfertaRegistrarInput) =>
    request<PeticionOfertaDto>(`/compras/peticiones/${id}/ofertas`, {
      method: 'POST',
      headers: idempotencyKey(nuevoUuid()),
      body: JSON.stringify(input),
    }),
  adjudicar: (
    id: string,
    input: AdjudicarPeticionInput,
    version: number,
    clave: string,
  ) =>
    request<PeticionOfertaDto>(`/compras/peticiones/${id}/adjudicar`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  pedidos: () => request<PedidoCompraDetalleDto[]>('/compras/pedidos'),
  pedido: (id: string) =>
    request<PedidoCompraDetalleDto>(`/compras/pedidos/${id}`),
  recibir: (id: string, input: RecepcionCreateInput, clave: string) =>
    request<PedidoCompraDetalleDto>(`/compras/pedidos/${id}/recepciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  facturar: (id: string, input: FacturaPedidoCreateInput, clave: string) =>
    request<{ factura: InvoiceDto; cuadre: CuadreFacturaDto | null }>(
      `/compras/pedidos/${id}/factura`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
  cuadre: (invoiceId: string) =>
    request<CuadreFacturaDto | null>(`/compras/facturas/${invoiceId}/cuadre`),
  /** Hojas de entrada de servicios (SES) de un pedido u obra. */
  hojasServicio: (q: { pedidoId?: string; projectId?: string } = {}) =>
    request<HojaServicioDto[]>(`/compras/hojas-servicio${qs(q)}`),
  crearHojaServicio: (
    pedidoId: string,
    input: HojaServicioCreateInput,
    clave: string,
  ) =>
    request<HojaServicioDto>(`/compras/pedidos/${pedidoId}/hojas-servicio`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  decidirHojaServicio: (
    id: string,
    accion: 'aceptar' | 'rechazar',
    version: number,
    clave: string,
    motivo?: string,
  ) =>
    request<HojaServicioDto>(`/compras/hojas-servicio/${id}/${accion}`, {
      method: 'POST',
      body: JSON.stringify(accion === 'rechazar' ? { motivo } : {}),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  /** Anula una recepción no facturada (If-Match de la recepción). */
  anularRecepcion: (
    id: string,
    input: AnulacionRecepcionInput,
    version: number,
    clave: string,
  ) =>
    request<PedidoCompraDetalleDto>(`/compras/recepciones/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
};

/** Talonarios y talones / cheques bancarios. */
export const talonesApi = {
  talonarios: () => request<TalonarioDto[]>('/tesoreria/talonarios'),
  crearTalonario: (input: TalonarioCreateInput, clave: string) =>
    request<TalonarioDto>('/tesoreria/talonarios', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  anularTalonario: (id: string, version: number) =>
    request<TalonarioDto>(`/tesoreria/talonarios/${id}/anular`, {
      method: 'POST',
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  talones: (direccion?: string) =>
    request<TalonDto[]>(`/tesoreria/talones${qs({ direccion })}`),
  emitir: (input: TalonCreateInput, clave: string) =>
    request<TalonDto>('/tesoreria/talones', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  accion: (
    id: string,
    input: TalonAccionInput,
    version: number,
    clave: string,
  ) =>
    request<TalonDto>(`/tesoreria/talones/${id}/acciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  /** Soporte determinista de impresión / remesa interna (solo lectura). */
  soporte: (ids: readonly string[]) =>
    request<SoporteTalonesDto>(
      `/tesoreria/soporte-talones${qs({ ids: ids.join(',') })}`,
    ),
  /** Marca de impresión o soporte bancario (Fase 25); versión de cada talón en el cuerpo. */
  marcarImpresion: (input: MarcarImpresionTalonesInput, clave: string) =>
    request<MarcaImpresionTalonesDto>('/tesoreria/soporte-talones/marcar', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
};

/** EAM de maquinaria: ficha, contadores, asignaciones, planes, órdenes y explotación. */
export const eamApi = {
  equipos: (projectId?: string) =>
    request<EquipoEamDto[]>(`/eam/equipos${qs({ projectId })}`),
  equipo: (id: string) => request<EquipoEamDto>(`/eam/equipos/${id}`),
  ficha: (id: string, input: FichaEquipoInput, version: number) =>
    request<EquipoEamDto>(`/eam/equipos/${id}/ficha`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  lecturas: (id: string) =>
    request<LecturaContadorDto[]>(`/eam/equipos/${id}/lecturas`),
  registrarLectura: (
    id: string,
    input: LecturaContadorInput,
    version: number,
    clave: string,
  ) =>
    request<EquipoEamDto>(`/eam/equipos/${id}/lecturas`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  asignaciones: (id: string) =>
    request<AsignacionDto[]>(`/eam/equipos/${id}/asignaciones`),
  asignar: (id: string, input: AsignacionCreateInput, clave: string) =>
    request<AsignacionDto>(`/eam/equipos/${id}/asignaciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  cerrarAsignacion: (id: string, hasta: string, version: number) =>
    request<AsignacionDto>(`/eam/asignaciones/${id}/cerrar`, {
      method: 'POST',
      body: JSON.stringify({ hasta }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  planes: (id: string) =>
    request<PlanMantenimientoDto[]>(`/eam/equipos/${id}/planes`),
  crearPlan: (id: string, input: PlanCreateInput, clave: string) =>
    request<PlanMantenimientoDto>(`/eam/equipos/${id}/planes`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  actualizarPlan: (id: string, input: PlanUpdateInput, version: number) =>
    request<PlanMantenimientoDto>(`/eam/planes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  generarOrdenes: (clave: string) =>
    request<OrdenTrabajoDto[]>('/eam/planes/generar-ordenes', {
      method: 'POST',
      body: JSON.stringify({}),
      headers: idempotencyKey(clave),
    }),
  ordenes: (
    f: { equipoId?: string; projectId?: string; estado?: string } = {},
  ) => request<OrdenTrabajoDto[]>(`/eam/ordenes${qs(f)}`),
  crearOrden: (input: OrdenCreateInput, clave: string) =>
    request<OrdenTrabajoDto>('/eam/ordenes', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  accionOrden: (
    id: string,
    input: OrdenAccionInput,
    version: number,
    clave: string,
  ) =>
    request<OrdenTrabajoDto>(`/eam/ordenes/${id}/acciones`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  explotacion: (f: {
    desde: string;
    hasta: string;
    projectId?: string;
    jornadaHoras?: number;
  }) => request<ExplotacionDto>(`/eam/explotacion${qs(f)}`),
  /* ── Fase 16: repuestos de almacén, telemetría y tarifa interna ── */
  consumirRepuestos: (
    id: string,
    input: ConsumoRepuestosInput,
    version: number,
    clave: string,
  ) =>
    request<OrdenTrabajoDto>(`/eam/ordenes/${id}/repuestos`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  ingestaTelemetria: (
    id: string,
    input: IngestaTelemetriaInput,
    version: number,
    clave: string,
  ) =>
    request<IngestaTelemetriaDto>(`/eam/equipos/${id}/telemetria`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  registroTelemetria: (id: string) =>
    request<RegistroTelemetriaDto[]>(`/eam/equipos/${id}/telemetria`),
  tarifaSugerida: (
    id: string,
    f: { desde: string; hasta: string; margenPct?: number },
  ) => request<TarifaSugeridaDto>(`/eam/equipos/${id}/tarifa-sugerida${qs(f)}`),
  aplicarTarifa: (
    id: string,
    input: AplicarTarifaInput,
    version: number,
    clave: string,
  ) =>
    request<EquipoEamDto>(`/eam/equipos/${id}/tarifa`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  /* ── Fase 26: preventivo automático, reservas/devoluciones y costes operativos ── */
  evaluarPreventivo: (input: EvaluarPreventivoInput, clave: string) =>
    request<EvaluacionPreventivoDto>('/eam/preventivo/evaluar', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  orden: (id: string) => request<OrdenTrabajoDto>(`/eam/ordenes/${id}`),
  reservarRepuestos: (
    id: string,
    input: ReservaRepuestosInput,
    version: number,
    clave: string,
  ) =>
    request<OrdenTrabajoDto>(`/eam/ordenes/${id}/reservas`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  liberarReserva: (
    id: string,
    input: LiberarReservaInput,
    version: number,
    clave: string,
  ) =>
    request<OrdenTrabajoDto>(`/eam/ordenes/${id}/reservas/liberar`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  devolverRepuestos: (
    id: string,
    input: DevolucionRepuestosInput,
    version: number,
    clave: string,
  ) =>
    request<OrdenTrabajoDto>(`/eam/ordenes/${id}/repuestos/devolucion`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  costesOperativos: (
    id: string,
    f: { desde?: string; hasta?: string; tipo?: string } = {},
  ) =>
    request<CosteOperativoDto[]>(
      `/eam/equipos/${id}/costes-operativos${qs(f)}`,
    ),
  crearCosteOperativo: (
    id: string,
    input: CosteOperativoCreateInput,
    clave: string,
  ) =>
    request<CosteOperativoDto>(`/eam/equipos/${id}/costes-operativos`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  anularCosteOperativo: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<CosteOperativoDto>(`/eam/costes-operativos/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
};

/** IoT de flota (Fase 14) conectado al maestro EAM (Fase 26). */
export const fleetIotApi = {
  alertas: (f: { estado?: string; equipoId?: string } = {}) =>
    request<IotAlertaDto[]>(`/fleet-iot/alertas${qs(f)}`),
  lecturas: (equipoId: string) =>
    request<TelemetriaLecturaDto[]>(
      `/fleet-iot/equipos/${equipoId}/telemetria`,
    ),
  reconocer: (id: string, version: number) =>
    request<IotAlertaDto>(`/fleet-iot/alertas/${id}/reconocer`, {
      method: 'PATCH',
      body: JSON.stringify({}),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  cerrar: (id: string, notas: string | null, version: number) =>
    request<IotAlertaDto>(`/fleet-iot/alertas/${id}/cerrar`, {
      method: 'PATCH',
      body: JSON.stringify({ notas }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

/** Bank Accounting: remesas SEPA, conciliación asistida y previsión de liquidez. */
export const bancaApi = {
  remesas: (f: { estado?: string; tipo?: string } = {}) =>
    request<RemesaDto[]>(`/tesoreria/remesas${qs(f)}`),
  crearRemesa: (input: RemesaCreateInput, clave: string) =>
    request<RemesaDto>('/tesoreria/remesas', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  generar: (id: string, version: number, clave: string) =>
    request<RemesaDto>(`/tesoreria/remesas/${id}/generar`, {
      method: 'POST',
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  remitir: (
    id: string,
    fecha: string,
    version: number,
    clave: string,
    justificacionSod?: string,
  ) =>
    request<RemesaDto>(`/tesoreria/remesas/${id}/remitir`, {
      method: 'POST',
      body: JSON.stringify({ fecha, justificacionSod }),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  anularRemesa: (id: string, motivo: string, version: number, clave: string) =>
    request<RemesaDto>(`/tesoreria/remesas/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  devolverPartida: (
    id: string,
    partidaId: string,
    input: { fecha: string; motivo: string },
    version: number,
    clave: string,
  ) =>
    request<RemesaDto>(
      `/tesoreria/remesas/${id}/partidas/${partidaId}/devolver`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  sugerencias: (bankAccountId: string) =>
    request<SugerenciasMovimientoDto[]>(
      `/bank-reconciliation/asistida/sugerencias${qs({ bankAccountId })}`,
    ),
  conciliar: (
    id: string,
    input: ConciliacionInput,
    version: number | undefined,
    clave: string,
  ) =>
    request<BankTransactionDto>(
      `/bank-reconciliation/transacciones/${id}/conciliacion`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  desconciliar: (
    id: string,
    input: DesconciliacionInput,
    version: number | undefined,
    clave: string,
  ) =>
    request<BankTransactionDto>(
      `/bank-reconciliation/transacciones/${id}/desconciliacion`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  liquidez: (f: {
    desde?: string;
    horizontes?: string;
    bankAccountId?: string;
    projectId?: string;
    plazoCobroDias?: number;
    plazoPagoDias?: number;
  }) => request<LiquidezDto>(`/tesoreria/liquidez${qs(f)}`),
  /* ── Fase 15: camt.053, pain.002, pólizas y supuestos de liquidez ── */
  importarCamt053: (input: ImportarCamtInput, clave: string) =>
    request<ImportacionCamtDto>('/bank-reconciliation/importar-camt053', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  estadoBanco: (
    id: string,
    input: EstadoRemesaInput,
    version: number,
    clave: string,
  ) =>
    request<ResultadoEstadoRemesaDto>(`/tesoreria/remesas/${id}/estado-banco`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  informesRemesa: (id: string) =>
    request<InformeEstadoRemesaDto[]>(`/tesoreria/remesas/${id}/informes`),
  polizas: () => request<LineaCreditoDto[]>('/tesoreria/polizas'),
  crearPoliza: (input: LineaCreditoCreateInput, clave: string) =>
    request<LineaCreditoDto>('/tesoreria/polizas', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  actualizarPoliza: (
    id: string,
    input: LineaCreditoUpdateInput,
    version: number,
  ) =>
    request<LineaCreditoDto>(`/tesoreria/polizas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  configuracionLiquidez: () =>
    request<ConfiguracionLiquidezDto>('/tesoreria/liquidez/configuracion'),
  /** Sin versión guardada (0) no se envía If-Match: es el alta. */
  guardarConfiguracionLiquidez: (
    input: ConfiguracionLiquidezInput,
    version: number,
  ) =>
    request<ConfiguracionLiquidezDto>('/tesoreria/liquidez/configuracion', {
      method: 'PUT',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  /* ── Fase 25: camt.052/054, divisa, conciliación automática y pólizas ── */
  importarCamtIso: (input: ImportarCamtIsoInput, clave: string) =>
    request<ImportacionCamtIsoDto>('/bank-reconciliation/importar-camt', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  reglasConciliacion: (bankAccountId?: string) =>
    request<ReglaConciliacionDto[]>(
      `/bank-reconciliation/reglas${qs({ bankAccountId })}`,
    ),
  crearReglaConciliacion: (
    input: ReglaConciliacionCreateInput,
    clave: string,
  ) =>
    request<ReglaConciliacionDto>('/bank-reconciliation/reglas', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  actualizarReglaConciliacion: (
    id: string,
    input: ReglaConciliacionUpdateInput,
    version: number | undefined,
  ) =>
    request<ReglaConciliacionDto>(`/bank-reconciliation/reglas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  conciliacionAutomatica: (input: ConciliacionAutomaticaInput, clave: string) =>
    request<ResultadoConciliacionAutomaticaDto>(
      '/bank-reconciliation/automatica',
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
  posicionDivisas: (tipos?: string) =>
    request<PosicionDivisasDto>(
      `/bank-reconciliation/posicion-divisas${qs({ tipos })}`,
    ),
  movimientosPoliza: (id: string) =>
    request<MovimientoPolizaDto[]>(`/tesoreria/polizas/${id}/movimientos`),
  interesesPoliza: (id: string, desde: string, hasta: string) =>
    request<InteresesPolizaDto>(
      `/tesoreria/polizas/${id}/intereses${qs({ desde, hasta })}`,
    ),
  registrarMovimientoPoliza: (
    id: string,
    input: MovimientoPolizaInput,
    version: number | undefined,
    clave: string,
  ) =>
    request<{ poliza: LineaCreditoDto; movimiento: MovimientoPolizaDto }>(
      `/tesoreria/polizas/${id}/movimientos`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  anularMovimientoPoliza: (
    id: string,
    movimientoId: string,
    input: AnularMovimientoPolizaInput,
    version: number | undefined,
    clave: string,
  ) =>
    request<{ poliza: LineaCreditoDto; movimiento: MovimientoPolizaDto }>(
      `/tesoreria/polizas/${id}/movimientos/${movimientoId}/anular`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
};

/** Descarga el fichero SEPA XML guardado de una remesa. */
export async function descargarRemesaXml(id: string): Promise<void> {
  const session = readStoredSession();
  const res = await fetch(`${API_URL}/tesoreria/remesas/${id}/xml`, {
    headers: session?.accessToken
      ? { Authorization: `Bearer ${session.accessToken}` }
      : {},
  });
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    throw errorDeRespuesta(res.status, body);
  }
  const nombre =
    /filename="([^"]+)"/.exec(
      res.headers.get('Content-Disposition') ?? '',
    )?.[1] ?? `remesa-${id}.xml`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/** Project System: retenciones, liberación por hito o aval y modificados. */
export const projectSystemApi = {
  retenciones: (projectId: string) =>
    request<RetencionesProyectoDto>(
      `/project-system/obras/${projectId}/retenciones`,
    ),
  liberaciones: (projectId: string) =>
    request<LiberacionRetencionDto[]>(
      `/project-system/obras/${projectId}/liberaciones`,
    ),
  liberar: (
    projectId: string,
    input: LiberacionRetencionInput,
    clave: string,
  ) =>
    request<LiberacionRetencionDto>(
      `/project-system/obras/${projectId}/liberaciones`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
  anularLiberacion: (id: string, motivo: string, version: number) =>
    request<LiberacionRetencionDto>(
      `/project-system/liberaciones/${id}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
      },
    ),
  /** Fase 17: propuestas de liberación sujetas a aprobación multinivel. */
  propuestas: (projectId: string) =>
    request<PropuestaLiberacionDto[]>(
      `/project-system/obras/${projectId}/liberaciones/propuestas`,
    ),
  proponer: (
    projectId: string,
    input: LiberacionRetencionInput,
    clave: string,
  ) =>
    request<PropuestaLiberacionDto>(
      `/project-system/obras/${projectId}/liberaciones/propuestas`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
  ejecutarPropuesta: (id: string, version: number, clave: string) =>
    request<PropuestaLiberacionDto>(
      `/project-system/liberaciones/propuestas/${id}/ejecutar`,
      {
        method: 'POST',
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  anularPropuesta: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<PropuestaLiberacionDto>(
      `/project-system/liberaciones/propuestas/${id}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...idempotencyKey(clave), ...siVersion(version) },
      },
    ),
  modificados: (contratoId: string) =>
    request<ModificadoSubcontrataDto[]>(
      `/project-system/subcontratas/${contratoId}/modificados`,
    ),
  crearModificado: (
    contratoId: string,
    input: ModificadoSubcontrataInput,
    clave: string,
  ) =>
    request<ModificadoSubcontrataDto[]>(
      `/project-system/subcontratas/${contratoId}/modificados`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
};

/** Lotes y números de serie del almacén. */
export const lotesApi = {
  listar: (q: {
    articuloId?: string;
    almacenId?: string;
    q?: string;
    conStock?: boolean;
  }) =>
    request<LoteDto[]>(
      `/almacen/lotes${qs({
        articuloId: q.articuloId,
        almacenId: q.almacenId,
        q: q.q,
        conStock: q.conStock ? 'true' : undefined,
      })}`,
    ),
  traza: (id: string) => request<TrazaLoteDto>(`/almacen/lotes/${id}`),
};

export const almacenApi = {
  resumen: () => request<ResumenAlmacenDto>('/almacen/resumen'),
  almacenes: () => request<AlmacenDto[]>('/almacen/almacenes'),
  crearAlmacen: (input: AlmacenCreateInput, clave: string) =>
    request<AlmacenDto>('/almacen/almacenes', postJson(input, clave)),
  actualizarAlmacen: (id: string, input: AlmacenUpdateInput, version: number) =>
    request<AlmacenDto>(`/almacen/almacenes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  articulos: (q?: string) =>
    request<ArticuloDto[]>(`/almacen/articulos${qs({ q })}`),
  crearArticulo: (input: ArticuloCreateInput, clave: string) =>
    request<ArticuloDto>('/almacen/articulos', postJson(input, clave)),
  existencias: (
    f: { almacenId?: string; q?: string; bajoMinimo?: boolean } = {},
  ) =>
    request<ExistenciaDto[]>(
      `/almacen/existencias${qs({
        almacenId: f.almacenId,
        q: f.q,
        bajoMinimo: f.bajoMinimo ? 'true' : undefined,
      })}`,
    ),
  stockMinimo: (id: string, stockMinimo: number, version: number) =>
    request<ExistenciaDto>(`/almacen/existencias/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ stockMinimo }),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  movimientos: (f: {
    almacenId?: string;
    projectId?: string;
    tipo?: string;
    desde?: string;
    hasta?: string;
    page: number;
    pageSize: number;
  }) => request<PaginaDto<MovimientoStockDto>>(`/almacen/movimientos${qs(f)}`),
  entrada: (input: EntradaStockInput, clave: string) =>
    request<MovimientoStockDto[]>('/almacen/entradas', postJson(input, clave)),
  consumo: (input: ConsumoObraInput, clave: string) =>
    request<MovimientoStockDto[]>('/almacen/consumos', postJson(input, clave)),
  devolucion: (input: DevolucionObraInput, clave: string) =>
    request<MovimientoStockDto[]>(
      '/almacen/devoluciones',
      postJson(input, clave),
    ),
  traspaso: (input: TraspasoStockInput, clave: string, version?: number) =>
    request<MovimientoStockDto>(
      '/almacen/traspasos',
      postJson(input, clave, version),
    ),
  regularizacion: (
    input: RegularizacionStockInput,
    clave: string,
    version?: number,
  ) =>
    request<MovimientoStockDto>(
      '/almacen/regularizaciones',
      postJson(input, clave, version),
    ),
  consumosObra: (projectId: string) =>
    request<ConsumoObraDto>(`/almacen/obras/${projectId}/consumos`),
};

/* ─────────────────────── Aprobaciones por umbral ─────────────────────── */

export const aprobacionesApi = {
  reglas: (operacion?: string) =>
    request<ReglaAprobacionDto[]>(`/aprobaciones/reglas${qs({ operacion })}`),
  crearRegla: (input: ReglaAprobacionCreateInput, clave: string) =>
    request<ReglaAprobacionDto>('/aprobaciones/reglas', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  actualizarRegla: (
    id: string,
    input: ReglaAprobacionUpdateInput,
    version: number,
  ) =>
    request<ReglaAprobacionDto>(`/aprobaciones/reglas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  solicitudes: (f: { estado?: string; operacion?: string; paraMi?: boolean }) =>
    request<SolicitudAprobacionDto[]>(
      `/aprobaciones/solicitudes${qs({
        estado: f.estado,
        operacion: f.operacion,
        paraMi: f.paraMi ? 'true' : undefined,
      })}`,
    ),
  estado: (operacion: OperacionAprobacion, entidadId: string) =>
    request<EstadoAprobacionDto>(
      `/aprobaciones/estado${qs({ operacion, entidadId })}`,
    ),
  solicitar: (
    operacion: OperacionAprobacion,
    entidadId: string,
    comentario: string | null,
    clave: string,
  ) =>
    request<SolicitudAprobacionDto>('/aprobaciones/solicitudes', {
      method: 'POST',
      body: JSON.stringify({ operacion, entidadId, comentario }),
      headers: idempotencyKey(clave),
    }),
  decidir: (
    id: string,
    accion: 'aprobar' | 'rechazar' | 'anular',
    body: {
      comentario?: string | null;
      motivo?: string;
      justificacionSod?: string | null;
    },
    version: number,
    clave: string,
  ) =>
    request<SolicitudAprobacionDto>(
      `/aprobaciones/solicitudes/${id}/${accion}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
      },
    ),
  reasignar: (
    id: string,
    input: ReasignarPasoInput,
    version: number,
    clave: string,
  ) =>
    request<SolicitudAprobacionDto>(
      `/aprobaciones/solicitudes/${id}/reasignar`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
      },
    ),
  escalar: (clave: string) =>
    request<SolicitudAprobacionDto[]>('/aprobaciones/escalar', {
      method: 'POST',
      body: JSON.stringify({}),
      headers: idempotencyKey(clave),
    }),
};

/** Gobierno: políticas de segregación de funciones, eventos y delegaciones. */
export const grcApi = {
  politicas: () => request<PoliticaSodDto[]>('/grc/sod/politicas'),
  actualizarPolitica: (
    conflicto: ConflictoSod,
    modo: ModoSod,
    version: number,
    clave: string,
  ) =>
    request<PoliticaSodDto[]>(`/grc/sod/politicas/${conflicto}`, {
      method: 'PUT',
      body: JSON.stringify({ modo }),
      headers: { ...siVersion(version), ...idempotencyKey(clave) },
    }),
  eventos: () =>
    request<
      {
        id: string;
        fecha: string;
        usuario: string | null;
        entidadId: string;
        datos: {
          resultado: 'bloqueado' | 'permitido';
          operacion: string;
          referencia: string;
          errorCode?: string;
          conflictos?: { conflicto: ConflictoSod; modo: ModoSod }[];
          excepciones?: {
            conflicto: ConflictoSod;
            modo: ModoSod;
            justificacion: string | null;
          }[];
        };
      }[]
    >('/grc/sod/eventos'),
  delegaciones: (todas = false) =>
    request<DelegacionDto[]>(
      `/grc/delegaciones${qs({ todas: todas ? 'true' : undefined })}`,
    ),
  crearDelegacion: (input: DelegacionCreateInput, clave: string) =>
    request<DelegacionDto>('/grc/delegaciones', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  revocarDelegacion: (id: string, version: number) =>
    request<DelegacionDto>(`/grc/delegaciones/${id}/revocar`, {
      method: 'POST',
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

/* ─────────────────────── Consolidación de grupo ─────────────────────── */

const postHolding = (body: unknown, clave?: string) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: clave ? idempotencyKey(clave) : {},
});

export const holdingApi = {
  sociedades: () => request<SociedadAccesibleDto[]>('/holding/sociedades'),
  permisos: () => request<PermisoConsolidacionDto[]>('/holding/permisos'),
  conceder: (email: string, clave: string) =>
    request<PermisoConsolidacionDto[]>(
      '/holding/permisos',
      postHolding({ email }, clave),
    ),
  revocar: (id: string) =>
    request<PermisoConsolidacionDto[]>(
      `/holding/permisos/${id}/revocar`,
      postHolding({}, nuevoUuid()),
    ),
  grupos: () => request<GrupoDto[]>('/holding/grupos'),
  crearGrupo: (nombre: string, clave: string) =>
    request<GrupoDto>('/holding/grupos', postHolding({ nombre }, clave)),
  integrar: (grupoId: string, input: MiembroCreateInput, clave: string) =>
    request<GrupoDto>(
      `/holding/grupos/${grupoId}/miembros`,
      postHolding(input, clave),
    ),
  actualizarMiembro: (
    grupoId: string,
    miembroId: string,
    input: MiembroUpdateInput,
    version: number,
  ) =>
    request<GrupoDto>(`/holding/grupos/${grupoId}/miembros/${miembroId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  /* Fase 40.1: cadena de titulares y % directo/efectivo a una fecha. */
  participaciones: (grupoId: string, hasta: string) =>
    request<ParticipacionesGrupoDto>(
      `/holding/grupos/${grupoId}/participaciones${qs({ hasta })}`,
    ),
  /* Group Reporting: alta de sociedades y tipos de cambio. */
  sociedadesGestionadas: () =>
    request<SociedadDto[]>('/holding/sociedades/gestionadas'),
  crearSociedad: (input: SociedadCreateInput, clave: string) =>
    request<SociedadDto>('/holding/sociedades', postHolding(input, clave)),
  actualizarSociedad: (
    id: string,
    input: SociedadUpdateInput,
    version: number,
  ) =>
    request<SociedadDto>(`/holding/sociedades/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  tiposCambio: (grupoId: string) =>
    request<TipoCambioDto[]>(`/holding/grupos/${grupoId}/tipos-cambio`),
  crearTipoCambio: (
    grupoId: string,
    input: TipoCambioCreateInput,
    clave: string,
  ) =>
    request<TipoCambioDto>(
      `/holding/grupos/${grupoId}/tipos-cambio`,
      postHolding(input, clave),
    ),
  actualizarTipoCambio: (
    grupoId: string,
    tipoId: string,
    tasa: number,
    version: number,
  ) =>
    request<TipoCambioDto>(
      `/holding/grupos/${grupoId}/tipos-cambio/${tipoId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ tasa }),
        headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
      },
    ),
  estados: (grupoId: string, desde: string, hasta: string) =>
    request<EstadosConsolidadosDto>(
      `/holding/grupos/${grupoId}/estados${qs({ desde, hasta })}`,
    ),
  tesoreria: (grupoId: string, hasta: string) =>
    request<TesoreriaGrupoDto>(
      `/holding/grupos/${grupoId}/tesoreria${qs({ hasta })}`,
    ),
  ajustes: (grupoId: string) =>
    request<AjusteConsolidacionDto[]>(`/holding/grupos/${grupoId}/ajustes`),
  crearAjuste: (
    grupoId: string,
    input: AjusteConsolidacionCreateInput,
    clave: string,
  ) =>
    request<AjusteConsolidacionDto>(
      `/holding/grupos/${grupoId}/ajustes`,
      postHolding(input, clave),
    ),
  anularAjuste: (
    grupoId: string,
    ajusteId: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<AjusteConsolidacionDto>(
      `/holding/grupos/${grupoId}/ajustes/${ajusteId}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...ifMatch(version), ...idempotencyKey(clave) },
      },
    ),
  cierres: (grupoId: string) =>
    request<CierreConsolidacionDto[]>(`/holding/grupos/${grupoId}/cierres`),
  cerrar: (
    grupoId: string,
    p: { desde: string; hasta: string; forzar: boolean },
    clave: string,
  ) =>
    request<CierreConsolidacionDto[]>(
      `/holding/grupos/${grupoId}/cierres`,
      postHolding(p, clave),
    ),
  /* Group Reporting avanzado (Fase 18). */
  casacion: (grupoId: string, desde: string, hasta: string) =>
    request<CasacionIntragrupoDto>(
      `/holding/grupos/${grupoId}/intercompania/casacion${qs({ desde, hasta })}`,
    ),
  eliminaciones: (grupoId: string, desde: string, hasta: string) =>
    request<EliminacionIntragrupoDto[]>(
      `/holding/grupos/${grupoId}/intercompania/eliminaciones${qs({ desde, hasta })}`,
    ),
  aplicarEliminaciones: (
    grupoId: string,
    p: { desde: string; hasta: string },
    clave: string,
  ) =>
    request<AplicacionEliminacionesDto>(
      `/holding/grupos/${grupoId}/intercompania/eliminaciones`,
      postHolding(p, clave),
    ),
  anularEliminacion: (
    grupoId: string,
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<EliminacionIntragrupoDto>(
      `/holding/grupos/${grupoId}/intercompania/eliminaciones/${id}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
      },
    ),
  fondoComercio: (grupoId: string, desde: string, hasta: string) =>
    request<FondoComercioGrupoDto>(
      `/holding/grupos/${grupoId}/fondo-comercio${qs({ desde, hasta })}`,
    ),
  registrarDeterioro: (
    grupoId: string,
    input: DeterioroFondoComercioCreateInput,
    clave: string,
  ) =>
    request<DeterioroFondoComercioDto>(
      `/holding/grupos/${grupoId}/fondo-comercio/deterioros`,
      postHolding(input, clave),
    ),
  anularDeterioro: (
    grupoId: string,
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<DeterioroFondoComercioDto>(
      `/holding/grupos/${grupoId}/fondo-comercio/deterioros/${id}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
      },
    ),
  nofcac: (grupoId: string, desde: string, hasta: string) =>
    request<EstadosNofcacDto>(
      `/holding/grupos/${grupoId}/nofcac${qs({ desde, hasta })}`,
    ),
  /* Group Reporting completo (Fase 23). */
  nofcacCompleto: (grupoId: string, desde: string, hasta: string) =>
    request<EstadosNofcacCompletosDto>(
      `/holding/grupos/${grupoId}/nofcac/completo${qs({ desde, hasta })}`,
    ),
  casacionSaldos: (grupoId: string, desde: string, hasta: string) =>
    request<CasacionSaldosDto>(
      `/holding/grupos/${grupoId}/intercompania/casacion-saldos${qs({ desde, hasta })}`,
    ),
  aplicarAjustesTransito: (
    grupoId: string,
    p: { desde: string; hasta: string },
    clave: string,
  ) =>
    request<AplicacionAjustesTransitoDto>(
      `/holding/grupos/${grupoId}/intercompania/ajustes-transito`,
      postHolding(p, clave),
    ),
  anularAjusteTransito: (
    grupoId: string,
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<AjusteTransitoDto>(
      `/holding/grupos/${grupoId}/intercompania/ajustes-transito/${id}/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...siVersion(version), ...idempotencyKey(clave) },
      },
    ),
  puestaEquivalencia: (grupoId: string, desde: string, hasta: string) =>
    request<PuestaEquivalenciaGrupoDto>(
      `/holding/grupos/${grupoId}/puesta-equivalencia${qs({ desde, hasta })}`,
    ),
};

/** Descarga los estados NOFCAC (CSV o JSON); devuelve la huella SHA-256. */
export async function descargarEstadosNofcac(
  grupoId: string,
  desde: string,
  hasta: string,
  formato: 'csv' | 'json',
  alcance: 'basico' | 'completo' = 'basico',
): Promise<string | null> {
  const session = readStoredSession();
  const res = await fetch(
    `${API_URL}/holding/grupos/${grupoId}/nofcac/exportar${qs(
      alcance === 'completo'
        ? { desde, hasta, formato, alcance }
        : { desde, hasta, formato },
    )}`,
    {
      headers: session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {},
    },
  );
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    throw errorDeRespuesta(res.status, body);
  }
  const nombre =
    /filename="([^"]+)"/.exec(
      res.headers.get('Content-Disposition') ?? '',
    )?.[1] ?? `nofcac-${desde}-${hasta}.${formato}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
  return res.headers.get('X-Content-SHA256');
}

/* ───────────────────── Solicitudes de material de obra ───────────────────── */

const postSolicitud = (body: unknown, clave: string, version?: number) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: {
    ...idempotencyKey(clave),
    ...(version !== undefined ? ifMatch(version) : {}),
  },
});

export const solicitudesMaterialApi = {
  listar: (f: { estado?: string; conFaltante?: boolean } = {}) =>
    request<SolicitudMaterialDto[]>(
      `/almacen/solicitudes${qs({
        estado: f.estado,
        conFaltante: f.conFaltante ? 'true' : undefined,
      })}`,
    ),
  crear: (input: SolicitudMaterialCreateInput, clave: string) =>
    request<SolicitudMaterialDto>(
      '/almacen/solicitudes',
      postSolicitud(input, clave),
    ),
  reservar: (id: string, version: number) =>
    request<SolicitudMaterialDto>(`/almacen/solicitudes/${id}/reservar`, {
      method: 'POST',
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  servir: (
    id: string,
    body: { fecha: string; lineas?: { lineaId: string; cantidad: number }[] },
    version: number,
    clave: string,
  ) =>
    request<{ solicitud: SolicitudMaterialDto }>(
      `/almacen/solicitudes/${id}/servir`,
      postSolicitud(body, clave, version),
    ),
  cancelar: (id: string, motivo: string, version: number, clave: string) =>
    request<SolicitudMaterialDto>(
      `/almacen/solicitudes/${id}/cancelar`,
      postSolicitud({ motivo }, clave, version),
    ),
  pedido: (
    id: string,
    body: {
      contactId: string;
      fecha: string;
      lineas: { lineaId: string; costeUnitario: number }[];
    },
    clave: string,
  ) =>
    request<{ solicitud: SolicitudMaterialDto; pedido: PurchaseOrderDto }>(
      `/almacen/solicitudes/${id}/pedido`,
      postSolicitud(body, clave),
    ),
};

/* ─────────────────────── Obra en curso (WIP) al cierre ─────────────────────── */

export const wipApi = {
  propuesta: (periodo: string) =>
    request<PropuestaWipDto[]>(`/wip/propuesta${qs({ periodo })}`),
  listar: (f: { periodo?: string; projectId?: string } = {}) =>
    request<WipDto[]>(`/wip${qs(f)}`),
  contabilizar: (periodo: string, projectId: string, clave: string) =>
    request<WipDto>('/wip', {
      method: 'POST',
      body: JSON.stringify({ periodo, projectId }),
      headers: idempotencyKey(clave),
    }),
  cierre: (periodo: string, clave: string) =>
    request<ResultadoCierreWipDto>('/wip/cierre', {
      method: 'POST',
      body: JSON.stringify({ periodo }),
      headers: idempotencyKey(clave),
    }),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<WipDto>(`/wip/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
};

/** Provisión por pérdidas previstas (contratos onerosos) al cierre de obra. */
export const provisionPerdidasApi = {
  propuesta: (periodo: string) =>
    request<PropuestaProvisionPerdidasDto[]>(
      `/provision-perdidas/propuesta${qs({ periodo })}`,
    ),
  listar: (f: { periodo?: string; projectId?: string } = {}) =>
    request<ProvisionPerdidasDto[]>(`/provision-perdidas${qs(f)}`),
  contabilizar: (periodo: string, projectId: string, clave: string) =>
    request<ProvisionPerdidasDto>('/provision-perdidas', {
      method: 'POST',
      body: JSON.stringify({ periodo, projectId }),
      headers: idempotencyKey(clave),
    }),
  cierre: (periodo: string, clave: string) =>
    request<ResultadoCierreProvisionPerdidasDto>('/provision-perdidas/cierre', {
      method: 'POST',
      body: JSON.stringify({ periodo }),
      headers: idempotencyKey(clave),
    }),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<ProvisionPerdidasDto>(`/provision-perdidas/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
};

/* ───────────────────────── Avales bancarios y garantías ───────────────────────── */

const accionAval =
  <T>(ruta: string) =>
  (id: string, input: T, version: number, clave: string) =>
    request<AvalDetalleDto>(`/avales/${id}/${ruta}`, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    });

export const avalesApi = {
  listar: (
    f: {
      projectId?: string;
      estado?: string;
      tipo?: string;
      direccion?: string;
      vivos?: string;
      venceEnDias?: number;
      q?: string;
    } = {},
  ) => request<AvalDto[]>(`/avales${qs(f)}`),
  resumen: (dias = 30) =>
    request<ResumenAvalesDto>(`/avales/resumen${qs({ dias })}`),
  detalle: (id: string) => request<AvalDetalleDto>(`/avales/${id}`),
  /** Cambio de tasa con fecha de efecto (PATCH con If-Match). */
  cambiarTasa: (
    id: string,
    tasaComisionAnualPct: number | null,
    tasaVigenteDesde: string,
    version: number,
  ) =>
    request<AvalDetalleDto>(`/avales/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ tasaComisionAnualPct, tasaVigenteDesde }),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
  crear: (input: AvalCreateInput, clave: string) =>
    request<AvalDetalleDto>('/avales', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  liberar: accionAval<AvalLiberarInput>('liberar'),
  ejecutar: accionAval<AvalEjecutarInput>('ejecutar'),
  prorrogar: accionAval<AvalProrrogaInput>('prorrogar'),
  comision: accionAval<AvalComisionInput>('comision'),
  avisos: (dias: number, clave: string) =>
    request<ResultadoAvisosAvalesDto>('/avales/avisos-vencimiento', {
      method: 'POST',
      body: JSON.stringify({ dias }),
      headers: idempotencyKey(clave),
    }),
  devengos: (f: { periodo?: string; avalId?: string } = {}) =>
    request<DevengoAvalDto[]>(`/avales/devengos${qs(f)}`),
  devengar: (periodo: string, clave: string) =>
    request<ResultadoDevengoAvalesDto>('/avales/devengos', {
      method: 'POST',
      body: JSON.stringify({ periodo }),
      headers: idempotencyKey(clave),
    }),
  anularDevengo: (id: string, motivo: string, version: number, clave: string) =>
    request<DevengoAvalDto>(`/avales/devengos/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
      headers: {
        ...(version > 0 ? ifMatch(version) : {}),
        ...idempotencyKey(clave),
      },
    }),
  devengoAutomatico: (hasta: string | undefined, clave: string) =>
    request<ResultadoDevengoAutomaticoDto>('/avales/devengos/automatico', {
      method: 'POST',
      body: JSON.stringify(hasta ? { hasta } : {}),
      headers: idempotencyKey(clave),
    }),
  ejecucionesDevengo: () =>
    request<EjecucionDevengoDto[]>('/avales/devengos/ejecuciones'),
  /** Lotes del devengo automático con los avisos de meses omitidos. */
  lotesDevengo: () => request<LoteDevengoDto[]>('/avales/devengos/lotes'),
  lineas: () => request<LineaAvalDto[]>('/avales/lineas'),
  crearLinea: (input: LineaAvalCreateInput, clave: string) =>
    request<LineaAvalDto>('/avales/lineas', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: idempotencyKey(clave),
    }),
  actualizarLinea: (id: string, input: LineaAvalUpdateInput, version: number) =>
    request<LineaAvalDto>(`/avales/lineas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
      headers: { ...ifMatch(version), ...idempotencyKey(nuevoUuid()) },
    }),
};

/* ───────────────────── Cierre y apertura del ejercicio ───────────────────── */

export const cierreEjercicioApi = {
  listar: () => request<CierreEjercicioDto[]>('/contabilidad/ejercicios'),
  propuesta: (ejercicio: number) =>
    request<PropuestaCierreEjercicioDto>(
      `/contabilidad/ejercicios/${ejercicio}/cierre`,
    ),
  cerrar: (ejercicio: number, clave: string) =>
    request<CierreEjercicioDto>(
      `/contabilidad/ejercicios/${ejercicio}/cerrar`,
      {
        method: 'POST',
        headers: idempotencyKey(clave),
      },
    ),
  revertir: (
    ejercicio: number,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<CierreEjercicioDto>(
      `/contabilidad/ejercicios/${ejercicio}/revertir`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: { ...ifMatch(version), ...idempotencyKey(clave) },
      },
    ),
  cuentasAnuales: (ejercicio: number) =>
    request<CuentasAnualesDto>(
      `/contabilidad/ejercicios/${ejercicio}/cuentas-anuales`,
    ),
  aplicacion: (ejercicio: number) =>
    request<PropuestaAplicacionResultadoDto>(
      `/contabilidad/ejercicios/${ejercicio}/aplicacion-resultado`,
    ),
  aplicarResultado: (
    ejercicio: number,
    input: AplicacionResultadoInput,
    clave: string,
  ) =>
    request<AplicacionResultadoDto>(
      `/contabilidad/ejercicios/${ejercicio}/aplicar-resultado`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: idempotencyKey(clave),
      },
    ),
  anularAplicacion: (
    ejercicio: number,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<AplicacionResultadoDto>(
      `/contabilidad/ejercicios/${ejercicio}/aplicacion-resultado/anular`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
        headers: {
          ...(version > 0 ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      },
    ),
};

/* ───────────────────── Conciliación de cierre (auxiliar ↔ mayor) ───────────────────── */

export const conciliacionApi = {
  consultar: (fecha?: string) =>
    request<ConciliacionCierreDto>(
      `/contabilidad/conciliacion${qs({ fecha })}`,
    ),
  historial: () =>
    request<ConciliacionCierreDto[]>('/contabilidad/conciliacion/historial'),
  registrar: (fecha: string | undefined, clave: string) =>
    request<ConciliacionCierreDto>('/contabilidad/conciliacion', {
      method: 'POST',
      body: JSON.stringify(fecha ? { fecha } : {}),
      headers: idempotencyKey(clave),
    }),
};

/**
 * Descarga de las cuentas anuales (CSV o JSON canónico). Devuelve la huella
 * SHA-256 del contenido, que también queda en la auditoría.
 */
export async function descargarCuentasAnuales(
  ejercicio: number,
  formato: 'csv' | 'json',
): Promise<string | null> {
  const session = readStoredSession();
  const res = await fetch(
    `${API_URL}/contabilidad/ejercicios/${ejercicio}/cuentas-anuales/exportar?formato=${formato}`,
    {
      headers: session?.accessToken
        ? { Authorization: `Bearer ${session.accessToken}` }
        : {},
    },
  );
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    throw errorDeRespuesta(res.status, body);
  }
  const nombre =
    /filename="([^"]+)"/.exec(
      res.headers.get('Content-Disposition') ?? '',
    )?.[1] ?? `cuentas-anuales-${ejercicio}.${formato}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
  return res.headers.get('X-Content-SHA256');
}

/* ───────────────────── Estimación al cierre (EAC) por obra ───────────────────── */

export const estimacionCierreApi = {
  obtener: (projectId: string) =>
    request<EstimacionCierreObraDto>(
      `/projects/${projectId}/estimacion-cierre`,
    ),
  /** Con versión 0 (nunca fijada) no se envía If-Match. */
  fijar: (
    projectId: string,
    input: EstimacionCierreSetInput,
    version: number,
    clave: string,
  ) =>
    request<EstimacionCierreObraDto>(
      `/projects/${projectId}/estimacion-cierre`,
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: {
          ...(version > 0 ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      },
    ),
};

/* ───────────────── Control analítico (centros, repartos y forecast) ───────────────── */

const postCo = (body: unknown, clave?: string, version?: number) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: {
    ...(clave ? idempotencyKey(clave) : {}),
    ...siVersion(version),
  },
});
const patchCo = (body: unknown, version: number) => ({
  method: 'PATCH',
  body: JSON.stringify(body),
  headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
});

export const coPaApi = {
  cubo: ({ periodo, obraId, por }: CuboCoPaQuery) =>
    request<CuboCoPaDto>(
      `/co-pa/cubo${qs({ periodo, obraId, por: por.join(',') })}`,
    ),
  reparto: (id: string) => request<AbcRunDto>(`/co-pa/abc/${id}`),
  simular: (datos: AbcSimularInput, clave: string) =>
    request<AbcRunDto>('/co-pa/abc/simular', postCo(datos, clave)),
  contabilizar: (id: string, version: number, clave: string) =>
    request<AbcRunDto>(
      `/co-pa/abc/${id}/contabilizar`,
      postCo({}, clave, version),
    ),
  revertir: (id: string, version: number, motivo: string, clave: string) =>
    request<AbcRunDto>(
      `/co-pa/abc/${id}/revertir`,
      postCo({ motivo }, clave, version),
    ),
  conciliar: (periodo: string, clave: string) =>
    request<ConciliacionCoPaDto>(
      '/co-pa/conciliaciones',
      postCo({ periodo }, clave),
    ),
};

export const controlAnaliticoApi = {
  centros: () => request<CentroCosteDto[]>('/control-analitico/centros'),
  saldos: (desde: string, hasta: string) =>
    request<SaldoCentroDto[]>(
      `/control-analitico/centros/saldos${qs({ desde, hasta })}`,
    ),
  crearCentro: (input: CentroCosteCreateInput, clave: string) =>
    request<CentroCosteDto>('/control-analitico/centros', postCo(input, clave)),
  actualizarCentro: (
    id: string,
    input: CentroCosteUpdateInput,
    version: number,
  ) =>
    request<CentroCosteDto>(
      `/control-analitico/centros/${id}`,
      patchCo(input, version),
    ),
  ciclos: () => request<CicloRepartoDto[]>('/control-analitico/ciclos'),
  crearCiclo: (input: CicloRepartoCreateInput, clave: string) =>
    request<CicloRepartoDto>('/control-analitico/ciclos', postCo(input, clave)),
  activarCiclo: (id: string, activo: boolean, version: number) =>
    request<CicloRepartoDto>(
      `/control-analitico/ciclos/${id}`,
      patchCo({ activo }, version),
    ),
  simular: (id: string, desde: string, hasta: string) =>
    request<SimulacionRepartoDto>(
      `/control-analitico/ciclos/${id}/simular`,
      postCo({ desde, hasta }),
    ),
  ejecutar: (id: string, desde: string, hasta: string, clave: string) =>
    request<EjecucionRepartoDto>(
      `/control-analitico/ciclos/${id}/ejecutar`,
      postCo({ desde, hasta }, clave),
    ),
  ejecuciones: () =>
    request<EjecucionRepartoDto[]>('/control-analitico/ejecuciones'),
  revertir: (id: string, motivo: string, version: number, clave: string) =>
    request<EjecucionRepartoDto>(
      `/control-analitico/ejecuciones/${id}/revertir`,
      postCo({ motivo }, clave, version),
    ),
  costeObras: (hasta: string) =>
    request<CosteCompletoObraDto[]>(
      `/control-analitico/coste-obras${qs({ hasta })}`,
    ),
  escenarios: () => request<EscenarioDto[]>('/control-analitico/escenarios'),
  escenariosPredeterminados: () =>
    request<EscenarioDto[]>(
      '/control-analitico/escenarios/predeterminados',
      postCo({}, nuevoUuid()),
    ),
  actualizarEscenario: (
    id: string,
    input: EscenarioUpdateInput,
    version: number,
  ) =>
    request<EscenarioDto>(
      `/control-analitico/escenarios/${id}`,
      patchCo(input, version),
    ),
  forecast: (escenarioId: string, fecha: string, horizonte = 12) =>
    request<PrevisionDto>(
      `/control-analitico/forecast${qs({ escenarioId, fecha, horizonte })}`,
    ),
  fotos: (escenarioId?: string) =>
    request<FotoPrevisionDto[]>(
      `/control-analitico/fotos${qs({ escenarioId })}`,
    ),
  crearFoto: (
    input: { escenarioId: string; fecha: string; etiqueta: string },
    clave: string,
  ) =>
    request<FotoPrevisionDto>('/control-analitico/fotos', postCo(input, clave)),
  /* Fase 19: segmentos de ciclo y presupuesto por centro. */
  definirSegmentos: (
    id: string,
    input: SegmentosCicloInput,
    version: number,
    clave: string,
  ) =>
    request<CicloRepartoDto>(
      `/control-analitico/ciclos/${id}/segmentos`,
      postCo(input, clave, version),
    ),
  presupuestos: (ejercicio: number) =>
    request<PresupuestoCentroDto[]>(
      `/control-analitico/presupuestos${qs({ ejercicio })}`,
    ),
  controlPresupuesto: (ejercicio: number, mesHasta: number) =>
    request<PresupuestoCentrosRealDto>(
      `/control-analitico/presupuestos/control${qs({ ejercicio, mesHasta })}`,
    ),
  crearPresupuesto: (input: PresupuestoCentroCreateInput, clave: string) =>
    request<PresupuestoCentroDto>(
      '/control-analitico/presupuestos',
      postCo(input, clave),
    ),
  actualizarPresupuesto: (id: string, importe: number, version: number) =>
    request<PresupuestoCentroDto>(
      `/control-analitico/presupuestos/${id}`,
      patchCo({ importe }, version),
    ),
  /* Presupuesto por centro y clase de coste (Fase 24). */
  presupuestosClase: (ejercicio: number) =>
    request<PresupuestoClaseDto[]>(
      `/control-analitico/presupuestos-clase${qs({ ejercicio })}`,
    ),
  controlPresupuestoClases: (ejercicio: number, mesHasta: number) =>
    request<PresupuestoClasesRealDto>(
      `/control-analitico/presupuestos-clase/control${qs({ ejercicio, mesHasta })}`,
    ),
  crearPresupuestoClase: (input: PresupuestoClaseCreateInput, clave: string) =>
    request<PresupuestoClaseDto>(
      '/control-analitico/presupuestos-clase',
      postCo(input, clave),
    ),
  actualizarPresupuestoClase: (id: string, importe: number, version: number) =>
    request<PresupuestoClaseDto>(
      `/control-analitico/presupuestos-clase/${id}`,
      patchCo({ importe }, version),
    ),
};

/**
 * Reimputación del centro de coste de líneas de una compra (Fase 19), con
 * reparto multi-centro por línea (Fase 24).
 */
export const reimputarCentrosFactura = (
  invoiceId: string,
  input: ReimputarCentrosFacturaInput,
  version: number,
  clave: string,
) =>
  request<ReimputacionMultiCentroDto>(
    `/invoices/${invoiceId}/imputacion-centros`,
    postCo(input, clave, version),
  );

/* ───────────────────────── Close Cockpit (cierre mensual) ───────────────────────── */

export const cierreApi = {
  politica: () => request<PoliticaCierreDto>('/cierre/politica'),
  /** `version` 0 (nunca cambiada): sin If-Match. */
  fijarPolitica: (modo: ModoCierreTecnico, version: number) =>
    request<PoliticaCierreDto>('/cierre/politica', {
      method: 'PUT',
      body: JSON.stringify({ modo }),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  resumen: (ejercicio: number) =>
    request<ResumenCierreEjercicioDto>(`/cierre/${ejercicio}`),
  cockpit: (ejercicio: number, mes: number) =>
    request<CockpitCierreDto>(`/cierre/${ejercicio}/${mes}`),
  /** `version` 0 (tarea nunca firmada): sin If-Match. */
  firmar: (
    ejercicio: number,
    mes: number,
    codigo: string,
    input: FirmaTareaCierreInput,
    version: number,
  ) =>
    request<CockpitCierreDto>(`/cierre/${ejercicio}/${mes}/tareas/${codigo}`, {
      method: 'PUT',
      body: JSON.stringify(input),
      headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
    }),
  verificar: (ejercicio: number, mes: number, clave: string) =>
    request<CockpitCierreDto>(
      `/cierre/${ejercicio}/${mes}/verificar`,
      postCo({}, clave),
    ),
  cerrar: (ejercicio: number, mes: number, clave: string) =>
    request<CockpitCierreDto>(
      `/cierre/${ejercicio}/${mes}/cerrar`,
      postCo({}, clave),
    ),
};

/**
 * Opción 2 · Cierre mensual asistido: periodificaciones (6000/4009 con
 * reversión el día 1) y reapertura justificada. `If-Match` solo con
 * versión entera positiva; `Idempotency-Key` en las mutaciones.
 */
export const cierreMensualApi = {
  propuesta: (ejercicio: number, mes: number) =>
    request<PropuestaPeriodificacionDto>(
      `/cierre-mensual/${ejercicio}/${mes}/periodificacion/propuesta`,
    ),
  listar: (ejercicio: number, mes: number) =>
    request<PeriodificacionDto[]>(
      `/cierre-mensual/${ejercicio}/${mes}/periodificaciones`,
    ),
  preparar: (ejercicio: number, mes: number, clave: string) =>
    request<PeriodificacionDto>(
      `/cierre-mensual/${ejercicio}/${mes}/periodificacion`,
      postCo({}, clave),
    ),
  accion: (
    id: string,
    accion: 'recalcular' | 'aprobar',
    version: number,
    clave: string,
  ) =>
    request<PeriodificacionDto>(
      `/cierre-mensual/periodificaciones/${id}/${accion}`,
      postCo({}, clave, version),
    ),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<PeriodificacionDto>(
      `/cierre-mensual/periodificaciones/${id}/anular`,
      postCo({ motivo }, clave, version),
    ),
  reabrir: (
    ejercicio: number,
    mes: number,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    request<ReaperturaPeriodoDto>(
      `/cierre-mensual/${ejercicio}/${mes}/reabrir`,
      postCo({ motivo }, clave, version),
    ),
  reaperturas: (ejercicio: number, mes: number) =>
    request<ReaperturaPeriodoDto[]>(
      `/cierre-mensual/${ejercicio}/${mes}/reaperturas`,
    ),
};

/* ──────────── Fase 28: e-factura, registro fiscal y liquidación automática ──────────── */

/**
 * E-factura Facturae y libro de registros SII / VeriFactu. Las acciones
 * llevan `Idempotency-Key`; `If-Match` solo con versión entera positiva.
 */
export const facturacionElectronicaApi = {
  validar: (invoiceId: string) =>
    request<ValidacionEFacturaDto>(
      `/invoices/${invoiceId}/efactura/validacion`,
    ),
  generar: (invoiceId: string, clave: string) =>
    request<EFacturaDto>(`/invoices/${invoiceId}/efactura`, postCo({}, clave)),
  efacturas: (q: EFacturasQuery = {}) =>
    request<EFacturaDto[]>(
      `/efacturas${qs({ estado: q.estado, invoiceId: q.invoiceId })}`,
    ),
  enviar: (
    id: string,
    input: EFacturaEnvioInput,
    version: number,
    clave: string,
  ) =>
    request<EFacturaDto>(
      `/efacturas/${id}/envio`,
      postCo(input, clave, version),
    ),
  acuse: (
    id: string,
    input: EFacturaAcuseInput,
    version: number,
    clave: string,
  ) =>
    request<EFacturaDto>(
      `/efacturas/${id}/acuse`,
      postCo(input, clave, version),
    ),
  anular: (
    id: string,
    input: EFacturaAnularInput,
    version: number,
    clave: string,
  ) =>
    request<EFacturaDto>(
      `/efacturas/${id}/anular`,
      postCo(input, clave, version),
    ),
  registros: (q: RegistrosFiscalesQuery = {}) =>
    request<RegistroFiscalDto[]>(
      `/registros-fiscales${qs({
        sistema: q.sistema,
        estado: q.estado,
        invoiceId: q.invoiceId,
      })}`,
    ),
  registrar: (input: RegistroFiscalCreateInput, clave: string) =>
    request<RegistroFiscalDto>('/registros-fiscales', postCo(input, clave)),
  remitir: (id: string, version: number, clave: string) =>
    request<RegistroFiscalDto>(
      `/registros-fiscales/${id}/remitir`,
      postCo({}, clave, version),
    ),
  respuesta: (
    id: string,
    input: RegistroFiscalRespuestaInput,
    version: number,
    clave: string,
  ) =>
    request<RegistroFiscalDto>(
      `/registros-fiscales/${id}/respuesta`,
      postCo(input, clave, version),
    ),
  subsanar: (id: string, version: number, clave: string) =>
    request<RegistroFiscalDto>(
      `/registros-fiscales/${id}/subsanar`,
      postCo({}, clave, version),
    ),
  verificar: () =>
    request<VerificacionCadenaFiscalDto>('/registros-fiscales/verificar'),
};

/** Descarga el XML Facturae guardado de una e-factura. */
export async function descargarEFacturaXml(id: string): Promise<void> {
  const session = readStoredSession();
  const res = await fetch(`${API_URL}/efacturas/${id}/xml`, {
    headers: session?.accessToken
      ? { Authorization: `Bearer ${session.accessToken}` }
      : {},
  });
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    throw errorDeRespuesta(res.status, body);
  }
  const nombre =
    /filename="([^"]+)"/.exec(
      res.headers.get('Content-Disposition') ?? '',
    )?.[1] ?? `efactura-${id}.xml`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/** Cobros y pagos automatizados de vencimientos por reglas explícitas. */
export const liquidacionAutomaticaApi = {
  reglas: () =>
    request<ReglaLiquidacionAutoDto[]>(
      '/treasury/liquidacion-automatica/reglas',
    ),
  crearRegla: (input: ReglaLiquidacionAutoCreateInput, clave: string) =>
    request<ReglaLiquidacionAutoDto>(
      '/treasury/liquidacion-automatica/reglas',
      postCo(input, clave),
    ),
  actualizarRegla: (
    id: string,
    input: ReglaLiquidacionAutoUpdateInput,
    version: number,
  ) =>
    request<ReglaLiquidacionAutoDto>(
      `/treasury/liquidacion-automatica/reglas/${id}`,
      patchCo(input, version),
    ),
  simular: (id: string, fecha: string) =>
    request<SimulacionLiquidacionAutoDto>(
      `/treasury/liquidacion-automatica/reglas/${id}/simulacion${qs({ fecha })}`,
    ),
  ejecutar: (id: string, fecha: string, version: number, clave: string) =>
    request<EjecucionLiquidacionAutoDto>(
      `/treasury/liquidacion-automatica/reglas/${id}/ejecutar`,
      postCo({ fecha }, clave, version),
    ),
  ejecuciones: (reglaId?: string) =>
    request<EjecucionLiquidacionAutoDto[]>(
      `/treasury/liquidacion-automatica/ejecuciones${qs({ reglaId })}`,
    ),
};

/* ──────────── Fase 29: analítica ejecutiva, EVM y escenarios what-if ──────────── */

/** EVM por obra, cuadro ejecutivo multiempresa y simulador what-if. */
export const analiticaEjecutivaApi = {
  evm: (projectId: string, periodo?: string) =>
    request<EvmObraDto>(`/projects/${projectId}/evm${qs({ periodo })}`),
  cuadro: (q: CuadroEjecutivoQuery = {}) =>
    request<CuadroEjecutivoDto>(
      `/analitica-ejecutiva/cuadro${qs({
        hasta: q.hasta,
        sociedades: q.sociedades,
        q: q.q,
        estado: q.estado,
        soloAlertas: q.soloAlertas,
      })}`,
    ),
  escenarios: () =>
    request<EscenarioWhatIfDto[]>('/analitica-ejecutiva/escenarios'),
  escenario: (id: string) =>
    request<EscenarioWhatIfDto>(`/analitica-ejecutiva/escenarios/${id}`),
  crear: (input: EscenarioWhatIfCreateInput, clave: string) =>
    request<EscenarioWhatIfDto>(
      '/analitica-ejecutiva/escenarios',
      postCo(input, clave),
    ),
  actualizar: (
    id: string,
    input: EscenarioWhatIfUpdateInput,
    version: number,
  ) =>
    request<EscenarioWhatIfDto>(
      `/analitica-ejecutiva/escenarios/${id}`,
      patchCo(input, version),
    ),
  calcular: (id: string, version: number, clave: string) =>
    request<EscenarioWhatIfDto>(
      `/analitica-ejecutiva/escenarios/${id}/calcular`,
      postCo({}, clave, version),
    ),
  verificar: (id: string) =>
    request<VerificacionWhatIfDto>(
      `/analitica-ejecutiva/escenarios/${id}/verificar`,
    ),
  eliminar: (id: string, version: number, clave: string) =>
    request<void>(`/analitica-ejecutiva/escenarios/${id}`, {
      method: 'DELETE',
      headers: { ...ifMatch(version), ...idempotencyKey(clave) },
    }),
};

/** Fase 36: tesorería por obra, remesas pain.001 de obra y Norma 43. */
export const tesoreriaObraApi = {
  prevision: async (obraId: string, desde: string, hasta: string) =>
    previsionTesoreriaObraDtoSchema.parse(
      await request<unknown>(
        `/tesoreria/obras/${obraId}/prevision?${new URLSearchParams({ desde, hasta })}`,
      ),
    ),
  remesas: async (obraId: string) =>
    remesaObraDtoSchema
      .array()
      .parse(await request<unknown>(`/tesoreria/obras/${obraId}/remesas`)),
  crearRemesa: async (
    obraId: string,
    datos: RemesaObraCreateInput,
    clave: string,
  ) =>
    remesaObraDtoSchema.parse(
      await request<unknown>(`/tesoreria/obras/${obraId}/remesas`, {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  accionRemesa: async (
    id: string,
    accion: 'aprobar' | 'emitir',
    version: number,
    clave: string,
  ) =>
    remesaObraDtoSchema.parse(
      await request<unknown>(`/tesoreria/remesas-obra/${id}/${accion}`, {
        method: 'POST',
        headers: {
          ...(versionValida(version) ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      }),
    ),
  importarNorma43: async (datos: ImportarNorma43Input, clave: string) =>
    extractoNorma43DtoSchema.parse(
      await request<unknown>('/tesoreria/extractos-norma43', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  conciliarNorma43: async (id: string, version: number, clave: string) =>
    conciliacionNorma43DtoSchema.parse(
      await request<unknown>(`/tesoreria/extractos-norma43/${id}/conciliar`, {
        method: 'POST',
        headers: {
          ...(versionValida(version) ? ifMatch(version) : {}),
          ...idempotencyKey(clave),
        },
      }),
    ),
};

/** Fase 37: facturación B2B (series, emisión, rectificativas) y transporte fiscal. */
const postVersionado = (
  ruta: string,
  version: number,
  clave: string,
  datos?: unknown,
) =>
  request<unknown>(ruta, {
    method: 'POST',
    ...(datos !== undefined && { body: JSON.stringify(datos) }),
    headers: {
      ...(versionValida(version) ? ifMatch(version) : {}),
      ...idempotencyKey(clave),
    },
  });

export const facturacionB2bApi = {
  series: async () =>
    serieFacturacionDtoSchema
      .array()
      .parse(await request<unknown>('/facturacion-b2b/series')),
  crearSerie: async (datos: SerieFacturacionCreateInput, clave: string) =>
    serieFacturacionDtoSchema.parse(
      await request<unknown>('/facturacion-b2b/series', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  facturas: async () =>
    facturaB2bDtoSchema
      .array()
      .parse(await request<unknown>('/facturacion-b2b/facturas')),
  crearFactura: async (datos: FacturaB2bCreateInput, clave: string) =>
    facturaB2bDtoSchema.parse(
      await request<unknown>('/facturacion-b2b/facturas', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  accionFactura: async (
    id: string,
    accion: 'emitir' | 'anular',
    version: number,
    clave: string,
  ) =>
    facturaB2bDtoSchema.parse(
      await postVersionado(
        `/facturacion-b2b/facturas/${id}/${accion}`,
        version,
        clave,
      ),
    ),
  rectificar: async (
    id: string,
    version: number,
    datos: FacturaB2bRectificarInput,
    clave: string,
  ) =>
    facturaB2bDtoSchema.parse(
      await postVersionado(
        `/facturacion-b2b/facturas/${id}/rectificar`,
        version,
        clave,
        datos,
      ),
    ),
  transportes: async (obraId?: string) =>
    transporteDtoSchema
      .array()
      .parse(
        await request<unknown>(
          `/facturacion-b2b/transportes${obraId ? `?${new URLSearchParams({ obraId })}` : ''}`,
        ),
      ),
  crearTransporte: async (datos: TransporteCreateInput, clave: string) =>
    transporteDtoSchema.parse(
      await request<unknown>('/facturacion-b2b/transportes', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  accionTransporte: async (
    id: string,
    accion: 'expedir' | 'entregar' | 'anular' | 'vincular-factura',
    version: number,
    clave: string,
    datos?: Record<string, string>,
  ) =>
    transporteDtoSchema.parse(
      await postVersionado(
        `/facturacion-b2b/transportes/${id}/${accion}`,
        version,
        clave,
        datos ?? {},
      ),
    ),
};

/** Opción 1: aplicación de cobros (cash application) a vencimientos por obra. */
export const aplicacionCobrosApi = {
  cobros: async (estado?: EstadoCobroRecibido) =>
    cobroRecibidoDtoSchema
      .array()
      .parse(
        await request<unknown>(
          `/aplicacion-cobros${estado ? `?estado=${estado}` : ''}`,
        ),
      ),
  propuesta: async (q: {
    contactId: string;
    importeCentimos: string;
    obraId?: string;
    referencias?: string;
  }) => {
    const p = new URLSearchParams({
      contactId: q.contactId,
      importeCentimos: q.importeCentimos,
    });
    if (q.obraId) p.set('obraId', q.obraId);
    if (q.referencias) p.set('referencias', q.referencias);
    return propuestaAplicacionDtoSchema.parse(
      await request<unknown>(`/aplicacion-cobros/propuesta?${p}`),
    );
  },
  crear: async (datos: CobroRecibidoCreateInput, clave: string) =>
    cobroRecibidoDtoSchema.parse(
      await request<unknown>('/aplicacion-cobros', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  accion: async (
    id: string,
    accion: 'aplicar' | 'anular' | 'revertir',
    version: number,
    clave: string,
    datos?: { motivo: string },
  ) =>
    cobroRecibidoDtoSchema.parse(
      await postVersionado(
        `/aplicacion-cobros/${id}/${accion}`,
        version,
        clave,
        datos ?? {},
      ),
    ),
};

/** Opción 1: bloqueo automático de pagos por PRL/CAE caducada. */
export const cumplimientoPagosApi = {
  bloqueos: async (
    q: { contactId?: string; estado?: BloqueoCumplimientoDto['estado'] } = {},
  ) => {
    const p = new URLSearchParams();
    if (q.contactId) p.set('contactId', q.contactId);
    if (q.estado) p.set('estado', q.estado);
    const s = p.toString();
    return bloqueoCumplimientoDtoSchema
      .array()
      .parse(
        await request<unknown>(
          `/cumplimiento-pagos/bloqueos${s ? `?${s}` : ''}`,
        ),
      );
  },
  evaluacion: async (contactId?: string) =>
    evaluacionCumplimientoPagoDtoSchema
      .array()
      .parse(
        await request<unknown>(
          `/cumplimiento-pagos/evaluacion${contactId ? `?contactId=${contactId}` : ''}`,
        ),
      ),
  sincronizar: async (clave: string, contactId?: string) =>
    sincronizacionCumplimientoDtoSchema.parse(
      await request<unknown>('/cumplimiento-pagos/sincronizar', {
        method: 'POST',
        body: JSON.stringify(contactId ? { contactId } : {}),
        headers: idempotencyKey(clave),
      }),
    ),
  revisar: async (id: string, version: number, clave: string) =>
    bloqueoCumplimientoDtoSchema.parse(
      await postVersionado(
        `/cumplimiento-pagos/bloqueos/${id}/revisar`,
        version,
        clave,
      ),
    ),
};

/** Opción 1: propuestas de pago a proveedores por obra y bloqueos de pago. */
export const propuestasPagoApi = {
  propuestas: async (
    q: { obraId?: string; estado?: EstadoPropuestaPago } = {},
  ) => {
    const p = new URLSearchParams();
    if (q.obraId) p.set('obraId', q.obraId);
    if (q.estado) p.set('estado', q.estado);
    const s = p.toString();
    return propuestaPagoDtoSchema
      .array()
      .parse(await request<unknown>(`/propuestas-pago${s ? `?${s}` : ''}`));
  },
  generar: async (datos: PropuestaPagoCreateInput, clave: string) =>
    propuestaPagoDtoSchema.parse(
      await request<unknown>('/propuestas-pago', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  accion: async (
    id: string,
    accion: 'revisar' | 'aprobar' | 'remesar' | 'anular',
    version: number,
    clave: string,
    datos?: unknown,
  ) =>
    propuestaPagoDtoSchema.parse(
      await postVersionado(
        `/propuestas-pago/${id}/${accion}`,
        version,
        clave,
        datos ?? {},
      ),
    ),
  bloqueos: async (estado?: 'activo' | 'levantado') =>
    bloqueoPagoDtoSchema
      .array()
      .parse(
        await request<unknown>(
          `/propuestas-pago/bloqueos${estado ? `?estado=${estado}` : ''}`,
        ),
      ),
  bloquear: async (datos: BloqueoPagoCreateInput, clave: string) =>
    bloqueoPagoDtoSchema.parse(
      await request<unknown>('/propuestas-pago/bloqueos', {
        method: 'POST',
        body: JSON.stringify(datos),
        headers: idempotencyKey(clave),
      }),
    ),
  levantar: async (
    id: string,
    version: number,
    clave: string,
    motivo: string,
  ) =>
    bloqueoPagoDtoSchema.parse(
      await postVersionado(
        `/propuestas-pago/bloqueos/${id}/levantar`,
        version,
        clave,
        { motivo },
      ),
    ),
};

/** Opción 2 · Tramo 2: control presupuestario por obra (vigente, desviaciones y alertas). */
export const controlObraApi = {
  consultar: (projectId: string, ejercicio?: number, mes?: number) =>
    request<ControlObraDto>(
      `/control-presupuestario/obras/${projectId}${
        ejercicio && mes ? `?ejercicio=${ejercicio}&mes=${mes}` : ''
      }`,
    ),
  modificaciones: (projectId: string) =>
    request<ModificacionPresupuestoDto[]>(
      `/control-presupuestario/obras/${projectId}/modificaciones`,
    ),
  preparar: (
    projectId: string,
    body: ModificacionPresupuestoCreateInput,
    clave: string,
  ) =>
    request<ModificacionPresupuestoDto>(
      `/control-presupuestario/obras/${projectId}/modificaciones`,
      postCo(body, clave),
    ),
  decidir: (
    id: string,
    accion: 'aprobar' | 'rechazar' | 'anular',
    version: number,
    clave: string,
    motivo?: string,
  ) =>
    request<ModificacionPresupuestoDto>(
      `/control-presupuestario/modificaciones/${id}/${accion}`,
      postCo(motivo ? { motivo } : {}, clave, version),
    ),
  fijarUmbrales: (
    projectId: string,
    body: UmbralesObraInput,
    version: number,
  ) =>
    request<UmbralesObraDto>(
      `/control-presupuestario/obras/${projectId}/umbrales`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
        headers: { ...siVersion(version), ...idempotencyKey(nuevoUuid()) },
      },
    ),
  evaluar: (projectId: string, ejercicio: number, mes: number, clave: string) =>
    request<EvaluacionControlObraDto>(
      `/control-presupuestario/obras/${projectId}/evaluar`,
      postCo({ ejercicio, mes }, clave),
    ),
  fotos: (projectId: string) =>
    request<FotoControlObraDto[]>(
      `/control-presupuestario/obras/${projectId}/fotos`,
    ),
  alertas: (projectId: string) =>
    request<AlertaDesviacionDto[]>(
      `/control-presupuestario/obras/${projectId}/alertas`,
    ),
  reconocer: (id: string, nota: string, version: number, clave: string) =>
    request<AlertaDesviacionDto>(
      `/control-presupuestario/alertas/${id}/reconocer`,
      postCo({ nota }, clave, version),
    ),
};

/** Opción 2 · Tramo 3: periodificación complementaria, desglose por capítulo y CO-PA. */
export const analiticaObraApi = {
  propuesta: (ejercicio: number, mes: number) =>
    request<PropuestaComplementariaDto>(
      `/cierre-mensual/${ejercicio}/${mes}/complementaria/propuesta`,
    ),
  listar: (ejercicio: number, mes: number) =>
    request<ComplementariaDto[]>(
      `/cierre-mensual/${ejercicio}/${mes}/complementarias`,
    ),
  preparar: (
    ejercicio: number,
    mes: number,
    body: ComplementariaCreateInput,
    clave: string,
  ) =>
    request<ComplementariaDto>(
      `/cierre-mensual/${ejercicio}/${mes}/complementaria`,
      postCo(body, clave),
    ),
  accion: (
    id: string,
    accion: 'recalcular' | 'aprobar',
    version: number,
    clave: string,
  ) =>
    request<ComplementariaDto>(
      `/cierre-mensual/complementarias/${id}/${accion}`,
      postCo({}, clave, version),
    ),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<ComplementariaDto>(
      `/cierre-mensual/complementarias/${id}/anular`,
      postCo({ motivo }, clave, version),
    ),
  desglose: (projectId: string, ejercicio?: number, mes?: number) =>
    request<DesgloseCapitulosDto>(
      `/control-presupuestario/obras/${projectId}/capitulos${
        ejercicio && mes ? `?ejercicio=${ejercicio}&mes=${mes}` : ''
      }`,
    ),
  copa: (ejercicio: number, mes: number) =>
    request<CopaDto>(
      `/control-presupuestario/copa?ejercicio=${ejercicio}&mes=${mes}`,
    ),
  cierres: (ejercicio: number, mes: number) =>
    request<CierreCopaDto>(
      `/control-presupuestario/copa/cierres?ejercicio=${ejercicio}&mes=${mes}`,
    ),
  cerrar: (ejercicio: number, mes: number, clave: string) =>
    request<CierreCopaDto>(
      '/control-presupuestario/copa/cierres',
      postCo({ ejercicio, mes }, clave),
    ),
};

/**
 * Opción 3 · Fase 38: revaloración de saldos bancarios en divisa al cierre.
 * El alta de un tipo va sin If-Match; la corrección lleva la versión vigente.
 */
export const revaloracionDivisasApi = {
  tipos: (ejercicio: number, mes: number) =>
    request<TipoCierreDto[]>(
      `/revaloracion-divisas/periodos/${ejercicio}/${mes}/tipos`,
    ),
  fijarTipo: (
    ejercicio: number,
    mes: number,
    moneda: string,
    body: TipoCierreUpsertInput,
    clave: string,
    version?: number,
  ) =>
    request<TipoCierreDto>(
      `/revaloracion-divisas/periodos/${ejercicio}/${mes}/tipos/${encodeURIComponent(moneda)}`,
      { ...postCo(body, clave, version), method: 'PUT' },
    ),
  propuesta: (ejercicio: number, mes: number) =>
    request<PropuestaRevaloracionDto>(
      `/revaloracion-divisas/periodos/${ejercicio}/${mes}/propuesta`,
    ),
  listar: (ejercicio: number, mes: number) =>
    request<RevaloracionDto[]>(
      `/revaloracion-divisas/periodos/${ejercicio}/${mes}/revaloraciones`,
    ),
  preparar: (ejercicio: number, mes: number, clave: string) =>
    request<RevaloracionDto>(
      `/revaloracion-divisas/periodos/${ejercicio}/${mes}/revaloraciones`,
      postCo({}, clave),
    ),
  accion: (
    id: string,
    accion: 'recalcular' | 'aprobar',
    version: number,
    clave: string,
  ) =>
    request<RevaloracionDto>(
      `/revaloracion-divisas/revaloraciones/${id}/${accion}`,
      postCo({}, clave, version),
    ),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<RevaloracionDto>(
      `/revaloracion-divisas/revaloraciones/${id}/anular`,
      postCo({ motivo }, clave, version),
    ),
};

/**
 * Opción 3 · Fase 38.1: devengo de intereses de pólizas al cierre (borrador →
 * aprobado con asiento 6623 ↔ 5270 y reversión el día 1, o anulado) y
 * previsión de intereses futuros. Las acciones llevan la versión vigente.
 */
export const devengoInteresesPolizasApi = {
  prevision: (hasta: string, desde?: string) =>
    request<PrevisionInteresesDto>(
      `/devengo-intereses-polizas/prevision?${new URLSearchParams(
        desde ? { desde, hasta } : { hasta },
      )}`,
    ),
  propuesta: (ejercicio: number, mes: number) =>
    request<PropuestaDevengoInteresesDto>(
      `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/propuesta`,
    ),
  listar: (ejercicio: number, mes: number) =>
    request<DevengoInteresesDto[]>(
      `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/devengos`,
    ),
  preparar: (ejercicio: number, mes: number, clave: string) =>
    request<DevengoInteresesDto>(
      `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/devengos`,
      postCo({}, clave),
    ),
  accion: (
    id: string,
    accion: 'recalcular' | 'aprobar',
    version: number,
    clave: string,
  ) =>
    request<DevengoInteresesDto>(
      `/devengo-intereses-polizas/devengos/${id}/${accion}`,
      postCo({}, clave, version),
    ),
  anular: (id: string, motivo: string, version: number, clave: string) =>
    request<DevengoInteresesDto>(
      `/devengo-intereses-polizas/devengos/${id}/anular`,
      postCo({ motivo }, clave, version),
    ),
};

/** Opción 4 · Fase 41 — Plan de costes por centro y clase. */
export const planesCosteApi = {
  listar: (q: PlanCosteListQuery = {}) =>
    request<PlanCosteDto[]>(
      `/planes-coste${qs({ ejercicio: q.ejercicio, estado: q.estado })}`,
    ),
  obtener: (id: string) => request<PlanCosteDto>(`/planes-coste/${id}`),
  crear: (input: PlanCosteCreateInput, clave: string) =>
    request<PlanCosteDto>('/planes-coste', postCo(input, clave)),
  fijarLineas: (
    id: string,
    input: PlanCosteLineasInput,
    version: number,
    clave: string,
  ) =>
    request<PlanCosteDto>(`/planes-coste/${id}/lineas`, {
      method: 'PUT',
      body: JSON.stringify(input),
      headers: { ...idempotencyKey(clave), ...siVersion(version) },
    }),
  aprobar: (id: string, version: number, clave: string) =>
    request<PlanCosteDto>(
      `/planes-coste/${id}/aprobar`,
      postCo({}, clave, version),
    ),
  seguimiento: (id: string, mes: number, umbralAvisoPct?: number) =>
    request<SeguimientoPlanCosteDto>(
      `/planes-coste/${id}/seguimiento${qs({ mes, umbralAvisoPct })}`,
    ),
  comparar: (id: string, con: string) =>
    request<ComparacionPlanesDto>(`/planes-coste/${id}/comparar${qs({ con })}`),
  reglas: () => request<ReglaControlPlanDto[]>('/planes-coste/reglas'),
  crearRegla: (input: ReglaControlPlanCreateInput, clave: string) =>
    request<ReglaControlPlanDto>('/planes-coste/reglas', postCo(input, clave)),
  actualizarRegla: (
    id: string,
    input: ReglaControlPlanUpdateInput,
    version: number,
  ) =>
    request<ReglaControlPlanDto>(
      `/planes-coste/reglas/${id}`,
      patchCo(input, version),
    ),
  controlPreventivo: (input: ControlPreventivoPlanInput) =>
    request<ControlPreventivoPlanDto>(
      '/planes-coste/control-preventivo',
      postCo(input),
    ),
};

/** Fase 66: banco de precios, cuadro de compras, evaluaciones y acuerdos marco. */
const enviar66 = <T>(
  dto: Lector<T>,
  method: 'POST' | 'PUT',
  ruta: string,
  clave: string,
  d: object = {},
  version?: number,
) =>
  leer55(dto, `/compras/${ruta}`, {
    ...escritura56(clave, d, version),
    method,
  });
export const compraEstrategicaApi = {
  banco: (q: BancoPreciosQuery) =>
    leer55(bancoPreciosDtoSchema, `/compras/banco-precios${qs(q)}`),
  indices: (serie: string) =>
    leer55(indicePrecioDtoSchema.array(), `/compras/indices/${serie}`),
  indicadores: (periodo?: string) =>
    leer55(
      indicadoresComprasDtoSchema,
      `/compras/indicadores${qs({ periodo })}`,
    ),
  alertas: () => leer55(alertasComprasDtoSchema, '/compras/alertas'),
  evaluaciones: (proveedorId: string) =>
    leer55(
      evaluacionProveedorDtoSchema.array(),
      `/compras/proveedores/${proveedorId}/evaluaciones`,
    ),
  acuerdos: (q: AcuerdosMarcoQuery = {}) =>
    leer55(
      acuerdoMarcoConRappelDtoSchema.array(),
      `/compras/acuerdos-marco${qs(q)}`,
    ),
  excepciones: (q: ExcepcionesCompraQuery = {}) =>
    leer55(excepcionCompraDtoSchema.array(), `/compras/excepciones${qs(q)}`),
  altaPrecio: (d: PrecioManualInput, clave: string) =>
    enviar66(precioBancoDtoSchema, 'POST', 'banco-precios', clave, d),
  anularPrecio: (id: string, motivo: string, version: number, clave: string) =>
    enviar66(
      precioBancoDtoSchema,
      'POST',
      `banco-precios/${id}/anular`,
      clave,
      { motivo },
      version,
    ),
  sincronizar: (clave: string) =>
    enviar66(
      sincronizacionBancoDtoSchema,
      'POST',
      'banco-precios/sincronizar',
      clave,
    ),
  /** Sin versión, la primera vez. */
  fijarIndice: (
    serie: string,
    periodo: string,
    d: IndicePrecioInput,
    version: number | undefined,
    clave: string,
  ) =>
    enviar66(
      indicePrecioDtoSchema,
      'PUT',
      `indices/${serie}/${periodo}`,
      clave,
      d,
      version,
    ),
  evaluar: (proveedorId: string, d: EvaluacionProveedorInput, clave: string) =>
    enviar66(
      evaluacionProveedorDtoSchema,
      'POST',
      `proveedores/${proveedorId}/evaluaciones`,
      clave,
      d,
    ),
  crearAcuerdo: (d: AcuerdoMarcoInput, clave: string) =>
    enviar66(acuerdoMarcoDtoSchema, 'POST', 'acuerdos-marco', clave, d),
  editarAcuerdo: (
    id: string,
    d: AcuerdoMarcoInput,
    version: number,
    clave: string,
  ) =>
    enviar66(
      acuerdoMarcoDtoSchema,
      'PUT',
      `acuerdos-marco/${id}`,
      clave,
      d,
      version,
    ),
  cambiarAcuerdo: (
    id: string,
    accion: 'activar' | 'cancelar',
    version: number,
    clave: string,
  ) =>
    enviar66(
      acuerdoMarcoDtoSchema,
      'POST',
      `acuerdos-marco/${id}/${accion}`,
      clave,
      {},
      version,
    ),
  pedirExcepcion: (d: ExcepcionCompraInput, clave: string) =>
    enviar66(excepcionCompraDtoSchema, 'POST', 'excepciones', clave, d),
  decidirExcepcion: (
    id: string,
    d: DecidirExcepcionInput,
    version: number,
    clave: string,
  ) =>
    enviar66(
      excepcionCompraDtoSchema,
      'POST',
      `excepciones/${id}/decidir`,
      clave,
      d,
      version,
    ),
  cerrarMes: (periodo: string, clave: string) =>
    enviar66(
      indicadoresComprasDtoSchema,
      'POST',
      `indicadores/${periodo}/cerrar`,
      clave,
    ),
};

/** Fase 67: revisión de precios y contratación pública. */
const enviar67 = <T>(
  dto: Lector<T>,
  ruta: string,
  clave: string,
  d: object = {},
  version?: number,
  method: 'POST' | 'PUT' = 'POST',
) => leer55(dto, ruta, { ...escritura56(clave, d, version), method });
const rev67 = (contratoId: string) =>
  `/contratos/${contratoId}/revision-precios`;
export const contratacionPublicaApi = {
  revision: (contratoId: string) =>
    leer55(revisionContratoDtoSchema, rev67(contratoId)),
  garantias: (contratoId: string) =>
    leer55(garantiasContratoDtoSchema, `/contratos/${contratoId}/garantias`),
  demora: (contratoId: string) =>
    leer55(
      reclamacionesDemoraDtoSchema,
      `/contratos/${contratoId}/intereses-demora`,
    ),
  indices: (q: IndicesQuery = {}) =>
    leer55(indicesOficialesDtoSchema, `/indices${qs(q)}`),
  clasificaciones: () =>
    leer55(clasificacionesDtoSchema, '/clasificacion-contratista'),
  requisito: (q: RequisitoClasificacionQuery) =>
    leer55(
      requisitoClasificacionDtoSchema,
      `/clasificacion-contratista/requisito${qs(q)}`,
    ),
  /** Sin formulaId crea; con él corrige el borrador. */
  guardarFormula: (
    contratoId: string,
    d: FormulaRevisionInput,
    clave: string,
    formula?: { id: string; version: number },
  ) =>
    formula
      ? enviar67(
          formulaRevisionDtoSchema,
          `${rev67(contratoId)}/${formula.id}`,
          clave,
          d,
          formula.version,
          'PUT',
        )
      : enviar67(formulaRevisionDtoSchema, rev67(contratoId), clave, d),
  activarFormula: (
    contratoId: string,
    id: string,
    version: number,
    clave: string,
  ) =>
    enviar67(
      formulaRevisionDtoSchema,
      `${rev67(contratoId)}/${id}/activar`,
      clave,
      {},
      version,
    ),
  anularFormula: (
    contratoId: string,
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    enviar67(
      formulaRevisionDtoSchema,
      `${rev67(contratoId)}/${id}/anular`,
      clave,
      { motivo },
      version,
    ),
  calcular: (contratoId: string, d: CalcularRevisionInput, clave: string) =>
    enviar67(
      revisionPreciosDtoSchema,
      `${rev67(contratoId)}/calcular`,
      clave,
      d,
    ),
  facturar: (
    contratoId: string,
    id: string,
    d: FacturarRevisionInput,
    version: number,
    clave: string,
  ) =>
    enviar67(
      revisionPreciosDtoSchema,
      `${rev67(contratoId)}/revisiones/${id}/facturar`,
      clave,
      d,
      version,
    ),
  anularRevision: (
    contratoId: string,
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    enviar67(
      revisionPreciosDtoSchema,
      `${rev67(contratoId)}/revisiones/${id}/anular`,
      clave,
      { motivo },
      version,
    ),
  importarIndices: (d: ImportarIndicesInput, clave: string) =>
    enviar67(importacionIndicesDtoSchema, '/indices/importar', clave, d),
  registrarClasificacion: (d: ClasificacionInput, clave: string) =>
    enviar67(clasificacionDtoSchema, '/clasificacion-contratista', clave, d),
  reclamar: (contratoId: string, d: ReclamacionDemoraInput, clave: string) =>
    enviar67(
      reclamacionDemoraDtoSchema,
      `/contratos/${contratoId}/intereses-demora`,
      clave,
      d,
    ),
  cobrar: (
    contratoId: string,
    id: string,
    fechaCobro: string,
    version: number,
    clave: string,
  ) =>
    enviar67(
      reclamacionDemoraDtoSchema,
      `/contratos/${contratoId}/intereses-demora/${id}/cobrar`,
      clave,
      { fechaCobro },
      version,
    ),
};

/** Fase 68: comercial (embudo, ofertas, licitaciones y adjudicación). */
const com68 = (ruta: string) => `/comercial/${ruta}`;
const enviar68 = <T>(
  dto: Lector<T>,
  ruta: string,
  clave: string,
  d: object = {},
  version?: number,
  method: 'POST' | 'PUT' = 'POST',
) => leer55(dto, com68(ruta), { ...escritura56(clave, d, version), method });
export const comercialApi = {
  oportunidades: (q: OportunidadesQuery = {}) =>
    leer55(oportunidadesDtoSchema, com68(`oportunidades${qs(q)}`)),
  oportunidad: (id: string) =>
    leer55(oportunidadDetalleDtoSchema, com68(`oportunidades/${id}`)),
  licitaciones: () => leer55(licitacionesDtoSchema, com68('licitaciones')),
  parametros: () => leer55(parametrosComercialDtoSchema, com68('parametros')),
  indicadores: (q: IndicadoresComercialQuery = {}) =>
    leer55(indicadoresComercialDtoSchema, com68(`indicadores${qs(q)}`)),
  /** Sin versión crea; con ella corrige. */
  guardarOportunidad: (
    d: OportunidadInput,
    clave: string,
    o?: { id: string; version: number },
  ) =>
    o
      ? enviar68(
          oportunidadDtoSchema,
          `oportunidades/${o.id}`,
          clave,
          d,
          o.version,
          'PUT',
        )
      : enviar68(oportunidadDtoSchema, 'oportunidades', clave, d),
  descartar: (id: string, motivo: string, version: number, clave: string) =>
    enviar68(
      oportunidadDtoSchema,
      `oportunidades/${id}/descartar`,
      clave,
      { motivo },
      version,
    ),
  perder: (
    id: string,
    d: PerderOportunidadInput,
    version: number,
    clave: string,
  ) =>
    enviar68(
      oportunidadDtoSchema,
      `oportunidades/${id}/perder`,
      clave,
      d,
      version,
    ),
  /** Con oferta viva hace falta su versión: queda sustituida. */
  crearOferta: (
    oportunidadId: string,
    d: OfertaInput,
    clave: string,
    versionViva?: number,
  ) =>
    enviar68(
      ofertaDtoSchema,
      `oportunidades/${oportunidadId}/ofertas`,
      clave,
      d,
      versionViva,
    ),
  editarOferta: (id: string, d: OfertaInput, version: number, clave: string) =>
    enviar68(ofertaDtoSchema, `ofertas/${id}`, clave, d, version, 'PUT'),
  importarBc3: (
    id: string,
    d: ImportarBc3OfertaInput,
    version: number,
    clave: string,
  ) => enviar68(ofertaDtoSchema, `ofertas/${id}/bc3`, clave, d, version),
  aprobarMargen: (id: string, version: number, clave: string) =>
    enviar68(
      ofertaDtoSchema,
      `ofertas/${id}/aprobar-margen`,
      clave,
      {},
      version,
    ),
  presentar: (id: string, version: number, clave: string) =>
    enviar68(ofertaDtoSchema, `ofertas/${id}/presentar`, clave, {}, version),
  competidor: (id: string, d: CompetidorInput, clave: string) =>
    enviar68(competidorDtoSchema, `ofertas/${id}/competidores`, clave, d),
  adjudicar: (
    id: string,
    d: AdjudicarOfertaInput,
    version: number,
    clave: string,
  ) =>
    enviar68(
      adjudicacionDtoSchema,
      `ofertas/${id}/adjudicar`,
      clave,
      d,
      version,
    ),
  crearLicitacion: (d: LicitacionInput, clave: string) =>
    enviar68(licitacionDtoSchema, 'licitaciones', clave, d),
  descartarLicitacion: (
    id: string,
    motivo: string,
    version: number,
    clave: string,
  ) =>
    enviar68(
      licitacionDtoSchema,
      `licitaciones/${id}/descartar`,
      clave,
      { motivo },
      version,
    ),
  guardarParametros: (
    margenMinimoPb: number,
    clave: string,
    version?: number,
  ) =>
    enviar68(
      parametrosGuardadosDtoSchema,
      'parametros',
      clave,
      { margenMinimoPb },
      version,
      'PUT',
    ),
};

/** Fase 69: plan financiero integrado a 12–36 meses. */
const pf69 = (ruta = '') => `/plan-financiero${ruta}`;
export const planFinancieroApi = {
  planes: (q: PlanesFinancierosQuery = {}) =>
    leer55(planesFinancierosDtoSchema, pf69(qs(q))),
  detalle: (id: string) => leer55(planDetalleDtoSchema, pf69(`/${id}`)),
  comparativa: (id: string) =>
    leer55(comparativaPlanDtoSchema, pf69(`/${id}/comparativa`)),
  fuentes: (inicio: string, meses: number) =>
    leer55(fuentesPlanDtoSchema, pf69(`/fuentes${qs({ inicio, meses })}`)),
  /** Sin versión crea; con ella corrige el borrador. */
  guardar: (
    d: PlanFinancieroInput,
    clave: string,
    o?: { id: string; version: number },
  ) =>
    leer55(planCalculadoDtoSchema, pf69(o ? `/${o.id}` : ''), {
      ...escritura56(clave, d, o?.version),
      method: o ? 'PUT' : 'POST',
    }),
  escenario: (id: string, d: EscenarioPlanInput, clave: string) =>
    leer55(planCalculadoDtoSchema, pf69(`/${id}/escenarios`), {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  aprobar: (id: string, version: number, clave: string) =>
    leer55(planFinancieroDtoSchema, pf69(`/${id}/aprobar`), {
      ...escritura56(clave, {}, version),
      method: 'POST',
    }),
  reestimar: (id: string, d: ReestimarPlanInput, clave: string) =>
    leer55(reestimacionPlanDtoSchema, pf69(`/${id}/reestimar`), {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  /** Solo calcula: la API no guarda nada. */
  simular: (id: string, d: SimularPlanInput) =>
    leer55(simulacionPlanDtoSchema, pf69(`/${id}/simular`), {
      body: JSON.stringify(d),
      method: 'POST',
    }),
};

/** Fase 58: personal y productividad (el detalle personal, solo administración). */
export const personalApi = {
  plantilla: (periodo: string) =>
    leer55(plantillaMesDtoSchema, `/personal/plantilla${qs({ periodo })}`),
  calcular: (periodo: string, clave: string) =>
    leer55(plantillaMesDtoSchema, '/personal/plantilla/calcular', {
      ...escritura56(clave, { periodo }),
      method: 'POST',
    }),
  nominas: (q: NominasQuery = {}) =>
    leer55(nominasDtoSchema, `/personal/nominas${qs(q)}`),
  nomina: (id: string) =>
    leer55(nominaDetalleDtoSchema, `/personal/nominas/${id}`),
  registrar: (d: NominaInput, clave: string) =>
    leer55(nominaDtoSchema, '/personal/nominas', {
      ...escritura56(clave, d),
      method: 'POST',
    }),
  anular: (id: string, version: number, motivo: string, clave: string) =>
    leer55(nominaDtoSchema, `/personal/nominas/${id}/anular`, {
      ...escritura56(clave, { motivo }, version),
      method: 'POST',
    }),
  indicadores: (ejercicio: number) =>
    leer55(
      indicadoresPersonalDtoSchema,
      `/personal/indicadores${qs({ ejercicio })}`,
    ),
};

/** Fase 59: contratos compartidos; las decisiones siguen en la API. */
export const calidadActivosApi = {
  deterioros: (q: unknown = {}) =>
    leer55(
      deteriorosDtoSchema,
      `/deterioros${qs(deteriorosQuerySchema.parse(q))}`,
    ),
  detalle: (id: string) =>
    leer55(deterioroDetalleDtoSchema, `/deterioros/${id}`),
  dudosos: (fecha: string) =>
    leer55(
      dudosoCobroDtoSchema,
      `/dudoso-cobro${qs(dudosoCobroQuerySchema.parse({ fecha }))}`,
    ),
  retenciones: (fecha: string, projectId?: string) =>
    leer55(
      retencionesObraDtoSchema,
      `/retenciones-obra${qs(retencionesObraQuerySchema.parse({ fecha, projectId }))}`,
    ),
  revision: (trimestre: string) =>
    leer55(
      revisionActivosDtoSchema,
      `/deterioros/revision${qs(trimestreQuerySchema.parse({ trimestre }))}`,
    ),
  proponer: (d: unknown, clave: string) =>
    leer55(deterioroDtoSchema, '/deterioros', {
      ...escritura56(clave, deterioroSchema.parse(d)),
      method: 'POST',
    }),
  decidir: (
    id: string,
    version: number,
    accion: 'aprobar' | 'rechazar' | 'revertir' | 'baja',
    d: unknown,
    clave: string,
  ) => {
    if (!versionValida(version))
      throw new Error('Lee primero una versión válida del expediente');
    const cuerpo =
      accion === 'aprobar'
        ? {}
        : {
            rechazar: rechazarDeterioroSchema,
            revertir: revertirDeterioroSchema,
            baja: bajaDeterioroSchema,
          }[accion].parse(d);
    return leer55(deterioroDtoSchema, `/deterioros/${id}/${accion}`, {
      ...escritura56(clave, cuerpo, version),
      method: 'POST',
    });
  },
  gestion: (id: string, d: unknown, clave: string) =>
    leer55(gestionCobroDtoSchema, `/dudoso-cobro/${id}/gestiones`, {
      ...escritura56(clave, gestionCobroSchema.parse(d)),
      method: 'POST',
    }),
  prevision: (id: string, version: number, d: unknown, clave: string) => {
    if (!versionValida(version))
      throw new Error('Lee primero una versión válida de la retención');
    return leer55(
      previsionRetencionDtoSchema,
      `/retenciones-obra/${id}/prevision`,
      {
        ...escritura56(clave, previsionRetencionSchema.parse(d), version),
        method: 'POST',
      },
    );
  },
  firmar: (d: unknown, clave: string) =>
    leer55(firmaActivosDtoSchema, '/deterioros/revision', {
      ...escritura56(clave, revisionActivosSchema.parse(d)),
      method: 'POST',
    }),
};

/** Fase 42: leasing de equipos, estudios con SoD, coste total, previsión y seguros de flota. */
export const flotaLeasingApi = {
  leasings: (fecha?: string) =>
    leer55(
      leasingsDtoSchema,
      `/leasing${qs(fechaOpcionalQuerySchema.parse({ fecha }))}`,
    ),
  leasing: (id: string, fecha?: string) =>
    leer55(
      leasingDetalleDtoSchema,
      `/leasing/${id}${qs(fechaOpcionalQuerySchema.parse({ fecha }))}`,
    ),
  resumen: (fecha?: string) =>
    leer55(
      resumenLeasingDtoSchema,
      `/leasing/resumen${qs(fechaOpcionalQuerySchema.parse({ fecha }))}`,
    ),
  estudios: (q: unknown = {}) =>
    leer55(
      estudiosLeasingDtoSchema,
      `/leasing/estudios${qs(estudiosLeasingQuerySchema.parse(q))}`,
    ),
  coste: (equipoId: string, q: unknown) =>
    leer55(
      costeEquipoDtoSchema,
      `/flota/equipos/${equipoId}/coste-total${qs(costeEquipoQuerySchema.parse(q))}`,
    ),
  prevision: (equipoId: string, fecha?: string) =>
    leer55(
      previsionEquipoDtoSchema,
      `/flota/equipos/${equipoId}/prevision${qs(fechaOpcionalQuerySchema.parse({ fecha }))}`,
    ),
  seguros: (fecha?: string) =>
    leer55(
      segurosFlotaDtoSchema,
      `/flota/seguros${qs(fechaOpcionalQuerySchema.parse({ fecha }))}`,
    ),
  alta: (d: unknown, clave: string) =>
    leer55(leasingDtoSchema, '/leasing', {
      ...escritura56(clave, leasingSchema.parse(d)),
      method: 'POST',
    }),
  proponerCompra: (d: unknown, clave: string) =>
    leer55(estudioLeasingDtoSchema, '/leasing/estudios', {
      ...escritura56(clave, estudioCompraSchema.parse(d)),
      method: 'POST',
    }),
  proponerCancelacion: (leasingId: string, d: unknown, clave: string) =>
    leer55(
      estudioLeasingDtoSchema,
      `/leasing/${leasingId}/estudio-cancelacion`,
      {
        ...escritura56(clave, estudioCancelacionSchema.parse(d)),
        method: 'POST',
      },
    ),
  decidir: (
    id: string,
    version: number,
    accion: 'aprobar' | 'rechazar',
    d: unknown,
    clave: string,
  ) => {
    if (!versionValida(version))
      throw new Error('Lee primero una versión válida del estudio');
    const cuerpo = accion === 'aprobar' ? {} : rechazarEstudioSchema.parse(d);
    return leer55(
      estudioLeasingDtoSchema,
      `/leasing/estudios/${id}/${accion}`,
      {
        ...escritura56(clave, cuerpo, version),
        method: 'POST',
      },
    );
  },
  vincularSeguro: (
    polizaId: string,
    version: number,
    d: unknown,
    clave: string,
  ) => {
    if (!versionValida(version))
      throw new Error('Lee primero una versión válida de la póliza');
    return leer55(vinculoSeguroDtoSchema, `/flota/seguros/${polizaId}/equipo`, {
      ...escritura56(clave, vincularSeguroSchema.parse(d), version),
      method: 'POST',
    });
  },
};

/** Fase 70: riesgo de crédito de clientes, límites con SoD, reclamaciones, previsión y seguro. */
export const riesgoClientesApi = {
  riesgos: (fecha?: string) =>
    leer55(
      riesgosClientesDtoSchema,
      `/clientes/riesgo${qs(fechaRiesgoQuerySchema.parse({ fecha }))}`,
    ),
  riesgo: (clienteId: string, q: unknown = {}) =>
    leer55(
      riesgoClienteDtoSchema,
      `/clientes/${clienteId}/riesgo${qs(riesgoClienteQuerySchema.parse(q))}`,
    ),
  limites: () => leer55(limitesRiesgoDtoSchema, '/clientes/limites'),
  alertas: (fecha?: string) =>
    leer55(
      alertasCobroDtoSchema,
      `/cobros/alertas${qs(fechaRiesgoQuerySchema.parse({ fecha }))}`,
    ),
  prevision: (q: unknown = {}) =>
    leer55(
      previsionCobrosDtoSchema,
      `/cobros/prevision${qs(previsionCobrosQuerySchema.parse(q))}`,
    ),
  reclamaciones: () => leer55(reclamacionesDtoSchema, '/cobros/reclamaciones'),
  seguros: () => leer55(segurosCreditoDtoSchema, '/cobros/seguros-credito'),
  proponerLimite: (clienteId: string, d: unknown, clave: string) =>
    leer55(limiteRiesgoDtoSchema, `/clientes/${clienteId}/limite`, {
      ...escritura56(clave, limiteRiesgoSchema.parse(d)),
      method: 'PUT',
    }),
  decidirLimite: (
    id: string,
    version: number,
    accion: 'aprobar' | 'rechazar',
    d: unknown,
    clave: string,
  ) => {
    if (!versionValida(version))
      throw new Error('Lee primero una versión válida del límite');
    const cuerpo = accion === 'aprobar' ? {} : rechazarLimiteSchema.parse(d);
    return leer55(limiteRiesgoDtoSchema, `/clientes/limites/${id}/${accion}`, {
      ...escritura56(clave, cuerpo, version),
      method: 'POST',
    });
  },
  reclamar: (d: unknown, clave: string) =>
    leer55(reclamacionEjecutadaDtoSchema, '/cobros/reclamaciones/ejecutar', {
      ...escritura56(clave, ejecutarReclamacionesSchema.parse(d)),
      method: 'POST',
    }),
  registrarSeguro: (d: unknown, clave: string) =>
    leer55(seguroCreditoDtoSchema, '/cobros/seguros-credito', {
      ...escritura56(clave, seguroCreditoSchema.parse(d)),
      method: 'POST',
    }),
};

import {
  actualizarPosicionSchema,
  alertasBancosDtoSchema,
  cancelarPosicionSchema,
  cierreFinancieroDtoSchema,
  cierreFinancieroSchema,
  colocacionDtoSchema,
  colocacionSchema,
  colocacionesDtoSchema,
  conciliacionCirbeDtoSchema,
  covenantDtoSchema,
  covenantSchema,
  covenantsDtoSchema,
  evaluacionCovenantsDtoSchema,
  evaluarCovenantsSchema,
  excedentesDtoSchema,
  excedentesQuerySchema,
  fechaBancosQuerySchema,
  importarCirbeSchema,
  informesCirbeDtoSchema,
  liquidarColocacionSchema,
  motivoBancosSchema,
  poolBancarioDtoSchema,
  posicionBancariaDtoSchema,
  posicionBancariaSchema,
  posicionDetalleDtoSchema,
  proyeccionCovenantsDtoSchema,
} from '@erp/shared';

const versionada71 = (clave: string, d: object, version: number) => {
  if (!versionValida(version))
    throw new Error('Lee primero una versión válida del registro');
  return { ...escritura56(clave, d, version), method: 'POST' };
};
/** Fase 71: pool bancario, covenants, CIRBE, cierre financiero y colocación de excedentes con SoD. */
export const bancosApi = {
  pool: (fecha?: string) =>
    leer55(
      poolBancarioDtoSchema,
      `/bancos/pool${qs(fechaBancosQuerySchema.parse({ fecha }))}`,
    ),
  posicion: (id: string, fecha?: string) =>
    leer55(
      posicionDetalleDtoSchema,
      `/bancos/posiciones/${id}${qs(fechaBancosQuerySchema.parse({ fecha }))}`,
    ),
  alertas: (fecha?: string) =>
    leer55(
      alertasBancosDtoSchema,
      `/bancos/alertas${qs(fechaBancosQuerySchema.parse({ fecha }))}`,
    ),
  covenants: () => leer55(covenantsDtoSchema, '/bancos/covenants'),
  proyeccion: () =>
    leer55(proyeccionCovenantsDtoSchema, '/bancos/covenants/proyeccion'),
  informesCirbe: () => leer55(informesCirbeDtoSchema, '/bancos/cirbe'),
  conciliacionCirbe: (id: string) =>
    leer55(conciliacionCirbeDtoSchema, `/bancos/cirbe/${id}`),
  previsionCierre: (fecha: string) =>
    leer55(
      cierreFinancieroDtoSchema,
      `/bancos/cierre${qs(cierreFinancieroSchema.pick({ fecha: true }).parse({ fecha }))}`,
    ),
  excedentes: (q: unknown = {}) =>
    leer55(
      excedentesDtoSchema,
      `/bancos/excedentes${qs(excedentesQuerySchema.parse(q))}`,
    ),
  colocaciones: () => leer55(colocacionesDtoSchema, '/bancos/colocaciones'),
  crearPosicion: (d: unknown, clave: string) =>
    leer55(posicionBancariaDtoSchema, '/bancos/posiciones', {
      ...escritura56(clave, posicionBancariaSchema.parse(d)),
      method: 'POST',
    }),
  actualizarPosicion: (
    id: string,
    version: number,
    d: unknown,
    clave: string,
  ) =>
    leer55(posicionBancariaDtoSchema, `/bancos/posiciones/${id}`, {
      ...versionada71(clave, actualizarPosicionSchema.parse(d), version),
      method: 'PUT',
    }),
  cancelarPosicion: (id: string, version: number, d: unknown, clave: string) =>
    leer55(
      posicionBancariaDtoSchema,
      `/bancos/posiciones/${id}/cancelar`,
      versionada71(clave, cancelarPosicionSchema.parse(d), version),
    ),
  crearCovenant: (d: unknown, clave: string) =>
    leer55(covenantDtoSchema, '/bancos/covenants', {
      ...escritura56(clave, covenantSchema.parse(d)),
      method: 'POST',
    }),
  evaluarCovenants: (d: unknown, clave: string) =>
    leer55(evaluacionCovenantsDtoSchema, '/bancos/covenants/evaluar', {
      ...escritura56(clave, evaluarCovenantsSchema.parse(d)),
      method: 'POST',
    }),
  bajaCovenant: (id: string, version: number, d: unknown, clave: string) =>
    leer55(
      covenantDtoSchema,
      `/bancos/covenants/${id}/baja`,
      versionada71(clave, motivoBancosSchema.parse(d), version),
    ),
  importarCirbe: (d: unknown, clave: string) =>
    leer55(conciliacionCirbeDtoSchema, '/bancos/cirbe/importar', {
      ...escritura56(clave, importarCirbeSchema.parse(d)),
      method: 'POST',
    }),
  cerrar: (d: unknown, clave: string) =>
    leer55(cierreFinancieroDtoSchema, '/bancos/cierre', {
      ...escritura56(clave, cierreFinancieroSchema.parse(d)),
      method: 'POST',
    }),
  proponerColocacion: (d: unknown, clave: string) =>
    leer55(colocacionDtoSchema, '/bancos/colocaciones', {
      ...escritura56(clave, colocacionSchema.parse(d)),
      method: 'POST',
    }),
  decidirColocacion: (
    id: string,
    version: number,
    accion: 'aprobar' | 'rechazar' | 'liquidar' | 'anular',
    d: unknown,
    clave: string,
  ) => {
    const cuerpo =
      accion === 'aprobar'
        ? {}
        : accion === 'liquidar'
          ? liquidarColocacionSchema.parse(d)
          : motivoBancosSchema.parse(d);
    return leer55(
      colocacionDtoSchema,
      `/bancos/colocaciones/${id}/${accion}`,
      versionada71(clave, cuerpo, version),
    );
  },
};

import {
  alertasRiesgosDtoSchema,
  continuidadDtoSchema,
  controlesDtoSchema,
  fechaRiesgosQuerySchema,
  informeRiesgosDetalleDtoSchema,
  informesRiesgosDtoSchema,
  mapaRiesgosDtoSchema,
  pruebasControlDtoSchema,
  responsablesRiesgosDtoSchema,
  riesgoFichaDtoSchema,
  segurosDtoSchema,
  segurosObraDtoSchema,
} from '@erp/shared';

const enFecha = (ruta: string, fecha?: string) =>
  `${ruta}${qs(fechaRiesgosQuerySchema.parse({ fecha }))}`;
/** Fase 72: riesgos, controles con SoD, seguros por obra, continuidad e informe. */
export const riesgosApi = {
  responsables: () =>
    leer55(responsablesRiesgosDtoSchema, '/riesgos/responsables'),
  mapa: (fecha?: string) =>
    leer55(mapaRiesgosDtoSchema, enFecha('/riesgos', fecha)),
  ficha: (id: string, fecha?: string) =>
    leer55(riesgoFichaDtoSchema, enFecha(`/riesgos/${id}`, fecha)),
  alertas: (fecha?: string) =>
    leer55(alertasRiesgosDtoSchema, enFecha('/riesgos/alertas', fecha)),
  controles: (fecha?: string) =>
    leer55(controlesDtoSchema, enFecha('/controles', fecha)),
  pruebas: (id: string, fecha?: string) =>
    leer55(pruebasControlDtoSchema, enFecha(`/controles/${id}/pruebas`, fecha)),
  seguros: (fecha?: string) =>
    leer55(segurosDtoSchema, enFecha('/seguros', fecha)),
  obra: (id: string, fecha?: string) =>
    leer55(segurosObraDtoSchema, enFecha(`/obras/${id}/seguros`, fecha)),
  continuidad: () => leer55(continuidadDtoSchema, '/continuidad'),
  informes: () => leer55(informesRiesgosDtoSchema, '/riesgos/informes'),
  informe: (id: string) =>
    leer55(informeRiesgosDetalleDtoSchema, `/riesgos/informes/${id}`),
  /** El cuerpo llega ya validado con el esquema de su formulario. */
  escribir: <T>(
    dto: Lector<T>,
    ruta: string,
    d: object,
    clave: string,
    o: { metodo?: 'POST' | 'PUT'; version?: number } = {},
  ) =>
    leer55(dto, ruta, {
      ...('version' in o
        ? versionada71(clave, d, o.version!)
        : escritura56(clave, d)),
      method: o.metodo ?? 'POST',
    }),
};
