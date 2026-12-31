#!/usr/bin/env node
/**
 * Servidor MCP del ERP de DINTEL.
 *
 * Expone el ERP como herramientas para un agente. Todo pasa por la API HTTP
 * (apps/api): asi el agente queda sujeto a las mismas reglas de negocio que la
 * interfaz web, y no hay una segunda copia del calculo economico que mantener.
 *
 * Transporte stdio: stdout es el canal del protocolo. Cualquier traza va a
 * stderr; un console.log aqui corrompe la sesion MCP.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BASE_URL } from './api';
import { registrarObras } from './tools/obras';
import { registrarFacturas } from './tools/facturas';
import { registrarContactos } from './tools/contactos';
import { registrarAlbaranes } from './tools/albaranes';
import { registrarPedidos } from './tools/pedidos';
import { registrarTesoreria } from './tools/tesoreria';
import { registrarCumplimiento } from './tools/cumplimiento';
import { registrarPresupuestos } from './tools/presupuestos';
import { registrarCertificaciones } from './tools/certificaciones';
import { registrarDashboard } from './tools/dashboard';
import { registrarInformes } from './tools/informes';
import { registrarDocumentos } from './tools/documentos';
import { registrarLineasCertificacion } from './tools/lineas_certificacion';
import { registrarAuditoria } from './tools/auditoria';
import { registrarSubcontratas } from './tools/subcontratas';
import { registrarEdtSubcontrata } from './tools/edt-subcontrata';
import { registrarCotejoRecepciones } from './tools/cotejo-recepciones';
import { registrarTesoreriaObra } from './tools/tesoreria-obra';
import { registrarFacturacionB2b } from './tools/facturacion-b2b';
import { registrarAplicacionCobros } from './tools/aplicacion-cobros';
import { registrarPropuestasPago } from './tools/propuestas-pago';
import { registrarCumplimientoPagos } from './tools/cumplimiento-pagos';
import { registrarCierreMensual } from './tools/cierre-mensual';
import { registrarControlPresupuestarioObra } from './tools/control-presupuestario-obra';
import { registrarAnaliticaObra } from './tools/analitica-obra';
import { registrarPlanificacion } from './tools/planificacion';
import { registrarCoPa } from './tools/co-pa';
import { registrarContabilidad } from './tools/contabilidad';
import { registrarLibrosOficiales } from './tools/libros-oficiales';
import { registrarPgc } from './tools/pgc';
import { registrarInformesFinancieros } from './tools/informes-financieros';
import { registrarAnalisisFinanciero } from './tools/analisis-financiero';
import { registrarLiquidez } from './tools/liquidez';
import { registrarResultado } from './tools/resultado';
import { registrarFiscal } from './tools/fiscal';
import { registrarSociedades } from './tools/sociedades';
import { registrarCumplimientoLegal } from './tools/cumplimiento-legal';
import { registrarCuentasAuditoria } from './tools/cuentas-auditoria';
import { registrarVinculadas } from './tools/vinculadas';
import { registrarCompraEstrategica } from './tools/compra-estrategica';
import { registrarComercial } from './tools/comercial';
import { registrarPlanFinanciero } from './tools/plan-financiero';
import { registrarPersonal } from './tools/personal';
import { registrarCalidadActivos } from './tools/calidad-activos';
import { registrarFlotaLeasing } from './tools/flota-leasing';
import { registrarRiesgoClientes } from './tools/riesgo-clientes';
import { registrarBancos } from './tools/bancos';
import { registrarRiesgosSeguros } from './tools/riesgos-seguros';
import { registrarRevisionPrecios } from './tools/revision-precios';
import { registrarEconomiaObra } from './tools/economia-obra';
import { registrarActivos } from './tools/activos';
import { registrarAlmacen } from './tools/almacen';
import { registrarMargenes } from './tools/margenes';
import { registrarAprobaciones } from './tools/aprobaciones';
import { registrarHolding } from './tools/holding';
import { registrarControlAnalitico } from './tools/control-analitico';
import { registrarCloseCockpit } from './tools/close-cockpit';
import { registrarSolicitudesMaterial } from './tools/solicitudes-material';
import { registrarWip } from './tools/wip';
import { registrarAvales } from './tools/avales';
import { registrarCierre } from './tools/cierre';
import { registrarCartera } from './tools/cartera';
import { registrarCompras } from './tools/compras';
import { registrarTalonesProyecto } from './tools/talones-proyecto';
import { registrarBanca } from './tools/banca';
import { registrarBancaElectronica } from './tools/banca-electronica';
import { registrarTesoreriaTiempoReal } from './tools/tesoreria-tiempo-real';
import { registrarEam } from './tools/eam';
import { registrarEamAvanzado } from './tools/eam-avanzado';
import { registrarEamPredictivo } from './tools/eam-predictivo';
import { registrarGrcExtendido } from './tools/grc-extendido';
import { registrarGrc } from './tools/grc';
import { registrarGroupReportingAvanzado } from './tools/group-reporting-avanzado';
import { registrarGroupReportingCompleto } from './tools/group-reporting-completo';
import { registrarControllingAvanzado } from './tools/controlling-avanzado';
import { registrarPresupuestoClaseCoste } from './tools/presupuesto-clase-coste';
import { registrarLaboral } from './tools/laboral';
import { registrarLaboralSubcontratas } from './tools/laboral-subcontratas';
import { registrarObraDocumental } from './tools/obra-documental';
import { registrarFacturacionElectronica } from './tools/facturacion-electronica';
import { registrarAnaliticaEjecutiva } from './tools/analitica-ejecutiva';
import { registrarRevaloracionDivisas } from './tools/revaloracion-divisas';
import { registrarDevengoInteresesPolizas } from './tools/devengo-intereses-polizas';
import { registrarPlanCostes } from './tools/plan-costes';

async function main() {
  const server = new McpServer({
    name: 'erp-dintel',
    version: '0.3.0',
  });

  registrarObras(server);
  registrarContactos(server);
  registrarFacturas(server);
  registrarPedidos(server);
  registrarAlbaranes(server);
  registrarTesoreria(server);
  registrarCumplimiento(server);
  registrarPresupuestos(server);
  registrarCertificaciones(server);
  registrarDashboard(server);
  registrarInformes(server);
  registrarDocumentos(server);
  registrarLineasCertificacion(server);
  registrarAuditoria(server);
  registrarSubcontratas(server);
  registrarEdtSubcontrata(server);
  registrarCotejoRecepciones(server);
  registrarTesoreriaObra(server);
  registrarFacturacionB2b(server);
  registrarAplicacionCobros(server);
  registrarPropuestasPago(server);
  registrarCumplimientoPagos(server);
  registrarCierreMensual(server);
  registrarControlPresupuestarioObra(server);
  registrarPlanCostes(server);
  registrarAnaliticaObra(server);
  registrarPlanificacion(server);
  registrarCoPa(server);
  registrarContabilidad(server);
  registrarLibrosOficiales(server);
  registrarPgc(server);
  registrarAnalisisFinanciero(server);
  registrarInformesFinancieros(server);
  registrarLiquidez(server);
  registrarResultado(server);
  registrarFiscal(server);
  registrarSociedades(server);
  registrarCumplimientoLegal(server);
  registrarCuentasAuditoria(server);
  registrarVinculadas(server);
  registrarEconomiaObra(server);
  registrarCompraEstrategica(server);
  registrarRevisionPrecios(server);
  registrarComercial(server);
  registrarPlanFinanciero(server);
  registrarPersonal(server);
  registrarCalidadActivos(server);
  registrarFlotaLeasing(server);
  registrarRiesgoClientes(server);
  registrarBancos(server);
  registrarRiesgosSeguros(server);
  registrarActivos(server);
  registrarAlmacen(server);
  registrarMargenes(server);
  registrarAprobaciones(server);
  registrarHolding(server);
  registrarControlAnalitico(server);
  registrarCloseCockpit(server);
  registrarSolicitudesMaterial(server);
  registrarWip(server);
  registrarAvales(server);
  registrarCierre(server);
  registrarCartera(server);
  registrarCompras(server);
  registrarTalonesProyecto(server);
  registrarBanca(server);
  registrarBancaElectronica(server);
  registrarTesoreriaTiempoReal(server);
  registrarEam(server);
  registrarEamAvanzado(server);
  registrarEamPredictivo(server);
  registrarGrcExtendido(server);
  registrarGrc(server);
  registrarGroupReportingAvanzado(server);
  registrarGroupReportingCompleto(server);
  registrarControllingAvanzado(server);
  registrarPresupuestoClaseCoste(server);
  registrarLaboral(server);
  registrarLaboralSubcontratas(server);
  registrarObraDocumental(server);
  registrarFacturacionElectronica(server);
  registrarAnaliticaEjecutiva(server);
  registrarRevaloracionDivisas(server);
  registrarDevengoInteresesPolizas(server);

  await server.connect(new StdioServerTransport());
  console.error(`[erp-mcp] conectado. API: ${BASE_URL}`);
}

main().catch((e) => {
  console.error('[erp-mcp] fallo al arrancar:', e);
  process.exit(1);
});
