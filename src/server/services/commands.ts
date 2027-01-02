import 'server-only';
import { z } from 'zod';
import type { Actor } from '../policies/permissions';
import type { Result } from './result';
import { fail, ok } from './result';
import * as catalog from './catalog.service';
import * as pricing from './pricing.service';
import * as cartonCatalog from './carton-catalog.service';
import * as cartonPricing from './carton-pricing.service';
import * as kgPricing from './kg-pricing.service';
import * as receipts from './supplier-arrival.service';
import * as cartonInventory from './carton-inventory.service';
import * as stockCounts from './stock-count.service';
import * as openingStock from './opening-stock.service';
import * as supplierReceiptsSvc from './supplier-receipt.service';
import * as supplierDocumentsSvc from './supplier-document.service';
import * as supplierInvoicesSvc from './supplier-invoice.service';
import * as supplierPaymentsSvc from './supplier-payment.service';
import * as supplierAccountSvc from './supplier-account.service';
import * as supplierCostingSvc from './supplier-costing.service';
import * as replenishment from './replenishment.service';
import * as transfers from './transfer.service';
import * as promotions from './promotion.service';
import * as salesService from './sales.service';
import * as cash from './cash.service';
import * as expenses from './expense.service';
import * as usersService from './user.service';
import * as messaging from './messaging.service';
import * as notifications from './notification.service';
import * as organization from './organization.service';

/**
 * Point d'entrée unique des mutations métier.
 *
 * Chaque commande est validée (Zod), autorisée (RBAC serveur) puis exécutée
 * dans le service correspondant — toujours en transaction lorsque plusieurs
 * écritures sont concernées. Aucune logique métier ne vit dans les composants.
 */
const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('CREATE_CATEGORY'), input: z.unknown() }),
  z.object({ type: z.literal('UPDATE_CATEGORY'), input: z.unknown() }),
  z.object({ type: z.literal('TOGGLE_CATEGORY_ACTIVE'), input: z.object({ categoryId: z.uuid() }) }),
  z.object({ type: z.literal('CREATE_PRODUCT'), input: z.unknown() }),
  z.object({ type: z.literal('UPDATE_PRODUCT'), input: z.unknown() }),
  z.object({ type: z.literal('TOGGLE_PRODUCT_ACTIVE'), input: z.object({ productId: z.uuid() }) }),
  z.object({ type: z.literal('UPDATE_PRICE'), input: z.unknown() }),
  z.object({ type: z.literal('UPDATE_PACKAGING'), input: z.unknown() }),
  z.object({ type: z.literal('UPDATE_THRESHOLD'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_PACKAGING_VARIANT'), input: z.unknown() }),
  z.object({ type: z.literal('UPDATE_PACKAGING_VARIANT'), input: z.unknown() }),
  z.object({ type: z.literal('TOGGLE_PACKAGING_VARIANT'), input: z.object({ variantId: z.uuid() }) }),
  z.object({ type: z.literal('UPDATE_CARTON_PRICE'), input: z.unknown() }),
  z.object({ type: z.literal('SET_PRODUCT_KG_PRICE'), input: kgPricing.productKgPriceInputSchema }).strict(),
  z.object({ type: z.literal('RECORD_SUPPLIER_ARRIVAL'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_SUPPLIER'), input: z.unknown() }),
  z.object({ type: z.literal('RECORD_SUPPLIER_RECEIPT'), input: supplierReceiptsSvc.receiptCreateSchema }).strict(),
  z.object({ type: z.literal('VALIDATE_SUPPLIER_RECEIPT'), input: supplierReceiptsSvc.receiptDecisionSchema }).strict(),
  z.object({ type: z.literal('CONFIRM_SUPPLIER_DOCUMENT'), input: z.unknown() }),
  z.object({ type: z.literal('VOID_SUPPLIER_DOCUMENT'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_SUPPLIER_INVOICE'), input: z.unknown() }),
  z.object({ type: z.literal('VALIDATE_SUPPLIER_INVOICE'), input: z.unknown() }),
  z.object({ type: z.literal('CANCEL_SUPPLIER_INVOICE'), input: z.unknown() }),
  z.object({ type: z.literal('RECORD_SUPPLIER_PAYMENT'), input: z.unknown() }),
  z.object({ type: z.literal('CANCEL_SUPPLIER_PAYMENT'), input: z.unknown() }),
  z.object({ type: z.literal('RECORD_SUPPLIER_ADJUSTMENT'), input: z.unknown() }),
  z.object({ type: z.literal('ADD_RECEIPT_COST_COMPONENT'), input: z.unknown() }),
  z.object({ type: z.literal('REMOVE_RECEIPT_COST_COMPONENT'), input: z.unknown() }),
  z.object({ type: z.literal('ALLOCATE_RECEIPT_COSTS'), input: z.unknown() }),
  z.object({ type: z.literal('RECORD_OPENING_STOCK'), input: openingStock.openingStockSchema }).strict(),
  z.object({ type: z.literal('RECORD_CARTON_INVENTORY_EVENT'), input: cartonInventory.cartonInventoryInputSchema }).strict(),
  z.object({ type: z.literal('RECORD_DAILY_COUNT'), input: z.unknown() }),
  z.object({ type: z.literal('RESOLVE_ANOMALY'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_SELLER_SIGNAL'), input: z.unknown() }),
  z.object({ type: z.literal('PROPOSE_REPLENISHMENT'), input: replenishment.proposeSchema }).strict(),
  z.object({ type: z.literal('DECIDE_REPLENISHMENT'), input: replenishment.decideSchema }).strict(),
  z.object({ type: z.literal('CANCEL_REPLENISHMENT'), input: replenishment.cancelSchema }).strict(),
  z.object({ type: z.literal('DISPATCH_TRANSFER'), input: transfers.dispatchSchema }),
  z.object({ type: z.literal('RECEIVE_TRANSFER'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_PROMOTION'), input: z.unknown() }),
  z.object({ type: z.literal('STOP_PROMOTION'), input: z.object({ promotionId: z.uuid() }) }),
  z.object({ type: z.literal('OPEN_CASH_SESSION'), input: z.unknown() }),
  z.object({ type: z.literal('RECORD_CASH_OUT'), input: z.unknown() }),
  z.object({ type: z.literal('CLOSE_CASH_SESSION'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_SALE'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_CARTON_SALE'), input: z.unknown() }),
  z.object({ type: z.literal('REFUND_SALE'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_EXPENSE'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_EXPENSE_CATEGORY'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_RECURRING_EXPENSE'), input: z.unknown() }),
  z.object({ type: z.literal('PAY_RECURRING_EXPENSE'), input: z.unknown() }),
  z.object({ type: z.literal('SEND_MESSAGE'), input: z.unknown() }),
  z.object({ type: z.literal('MARK_NOTIFICATION_READ'), input: z.object({ notificationId: z.uuid() }) }),
  z.object({ type: z.literal('MARK_ALL_NOTIFICATIONS_READ'), input: z.object({}).optional() }),
  z.object({ type: z.literal('MARK_MESSAGE_READ'), input: z.object({ messageId: z.uuid() }) }),
  z.object({ type: z.literal('CREATE_USER'), input: z.unknown() }),
  z.object({ type: z.literal('CREATE_SITE'), input: z.unknown() }),
  z.object({ type: z.literal('SET_SITE_CARTON_ACTIVATION'), input: z.unknown() }),
  z.object({ type: z.literal('TOGGLE_USER_ACTIVE'), input: z.object({ userId: z.uuid() }) }),
  z.object({ type: z.literal('UPDATE_ORGANIZATION_SETTINGS'), input: z.unknown() }),
]);

export type ErpCommand = z.infer<typeof commandSchema>;

export type CommandData = Record<string, unknown> | null;

/** Exécute une commande validée et renvoie les données utiles au client. */
export async function runCommand(actor: Actor, raw: unknown): Promise<Result<CommandData>> {
  const parsed = commandSchema.safeParse(raw);
  if (!parsed.success) return fail('Commande inconnue ou mal formée.');
  const command = parsed.data;

  const result = await (async (): Promise<Result<CommandData>> => {
    switch (command.type) {
      case 'CREATE_CATEGORY':
        return catalog.createCategory(actor, command.input);
      case 'UPDATE_CATEGORY':
        return catalog.updateCategory(actor, command.input);
      case 'TOGGLE_CATEGORY_ACTIVE':
        return catalog.toggleCategoryActive(actor, command.input.categoryId);
      case 'CREATE_PRODUCT':
        return catalog.createProduct(actor, command.input);
      case 'UPDATE_PRODUCT':
        return catalog.updateProduct(actor, command.input);
      case 'TOGGLE_PRODUCT_ACTIVE':
        return catalog.toggleProductActive(actor, command.input.productId);
      case 'UPDATE_PRICE':
        return pricing.updatePrice(actor, command.input);
      case 'UPDATE_PACKAGING':
        return pricing.updatePackaging(actor, command.input);
      case 'UPDATE_THRESHOLD':
        return pricing.updateThreshold(actor, command.input);
      case 'CREATE_PACKAGING_VARIANT':
        return cartonCatalog.createPackagingVariant(actor, command.input);
      case 'UPDATE_PACKAGING_VARIANT':
        return cartonCatalog.updatePackagingVariant(actor, command.input);
      case 'TOGGLE_PACKAGING_VARIANT':
        return cartonCatalog.togglePackagingVariant(actor, command.input.variantId);
      case 'UPDATE_CARTON_PRICE':
        return cartonPricing.updateCartonPrice(actor, command.input);
      case 'SET_PRODUCT_KG_PRICE':
        return kgPricing.setProductKgPrice(actor, command.input);
      case 'RECORD_SUPPLIER_ARRIVAL':
        return receipts.recordSupplierArrival(actor, command.input);
      case 'CREATE_SUPPLIER':
        return supplierReceiptsSvc.createSupplier(actor, command.input);
      case 'RECORD_SUPPLIER_RECEIPT':
        return supplierReceiptsSvc.recordSupplierReceipt(actor, command.input);
      case 'VALIDATE_SUPPLIER_RECEIPT':
        return supplierReceiptsSvc.validateSupplierReceipt(actor, command.input);
      case 'CONFIRM_SUPPLIER_DOCUMENT':
        return supplierDocumentsSvc.confirmSupplierDocument(actor, command.input);
      case 'VOID_SUPPLIER_DOCUMENT':
        return supplierDocumentsSvc.voidSupplierDocument(actor, command.input);
      case 'CREATE_SUPPLIER_INVOICE':
        return supplierInvoicesSvc.createSupplierInvoice(actor, command.input);
      case 'VALIDATE_SUPPLIER_INVOICE':
        return supplierInvoicesSvc.validateSupplierInvoice(actor, command.input);
      case 'CANCEL_SUPPLIER_INVOICE':
        return supplierInvoicesSvc.cancelSupplierInvoice(actor, command.input);
      case 'RECORD_SUPPLIER_PAYMENT':
        return supplierPaymentsSvc.recordSupplierPayment(actor, command.input);
      case 'CANCEL_SUPPLIER_PAYMENT':
        return supplierPaymentsSvc.cancelSupplierPayment(actor, command.input);
      case 'RECORD_SUPPLIER_ADJUSTMENT':
        return supplierAccountSvc.recordSupplierAdjustment(actor, command.input);
      case 'ADD_RECEIPT_COST_COMPONENT':
        return supplierCostingSvc.addReceiptCostComponent(actor, command.input);
      case 'REMOVE_RECEIPT_COST_COMPONENT':
        return supplierCostingSvc.removeReceiptCostComponent(actor, command.input);
      case 'ALLOCATE_RECEIPT_COSTS':
        return supplierCostingSvc.allocateReceiptCosts(actor, command.input);
      case 'RECORD_CARTON_INVENTORY_EVENT':
        return cartonInventory.recordCartonInventoryEvent(actor, command.input);
      case 'RECORD_OPENING_STOCK':
        return openingStock.recordOpeningStock(actor, command.input);
      case 'RECORD_DAILY_COUNT':
        return stockCounts.recordDailyCount(actor, command.input);
      case 'RESOLVE_ANOMALY':
        return stockCounts.resolveAnomaly(actor, command.input);
      case 'CREATE_SELLER_SIGNAL':
        return replenishment.createSellerSignal(actor, command.input);
      case 'PROPOSE_REPLENISHMENT':
        return replenishment.proposeReplenishment(actor, command.input);
      case 'DECIDE_REPLENISHMENT':
        return replenishment.decideReplenishment(actor, command.input);
      case 'CANCEL_REPLENISHMENT':
        return replenishment.cancelReplenishment(actor, command.input);
      case 'DISPATCH_TRANSFER':
        return transfers.dispatchTransfer(actor, command.input);
      case 'RECEIVE_TRANSFER':
        return transfers.receiveTransfer(actor, command.input);
      case 'CREATE_PROMOTION':
        return promotions.createPromotion(actor, command.input);
      case 'STOP_PROMOTION':
        return promotions.stopPromotion(actor, command.input.promotionId);
      case 'OPEN_CASH_SESSION':
        return cash.openCashSession(actor, command.input);
      case 'RECORD_CASH_OUT':
        return cash.recordCashOut(actor, command.input);
      case 'CLOSE_CASH_SESSION':
        return cash.closeCashSession(actor, command.input);
      case 'CREATE_SALE':
        return salesService.createSale(actor, command.input);
      case 'CREATE_CARTON_SALE':
        return salesService.createCartonSale(actor, command.input);
      case 'REFUND_SALE':
        return salesService.refundSale(actor, command.input);
      case 'CREATE_EXPENSE':
        return expenses.createExpense(actor, command.input);
      case 'CREATE_EXPENSE_CATEGORY':
        return expenses.createExpenseCategory(actor, command.input);
      case 'CREATE_RECURRING_EXPENSE':
        return expenses.createRecurringExpense(actor, command.input);
      case 'PAY_RECURRING_EXPENSE':
        return expenses.payRecurringExpense(actor, command.input);
      case 'SEND_MESSAGE':
        return messaging.sendMessage(actor, command.input);
      case 'MARK_NOTIFICATION_READ':
        await notifications.markNotificationRead(actor, command.input.notificationId);
        return ok(null);
      case 'MARK_ALL_NOTIFICATIONS_READ':
        await notifications.markAllNotificationsRead(actor);
        return ok(null);
      case 'MARK_MESSAGE_READ':
        await messaging.markMessageRead(actor, command.input.messageId);
        return ok(null);
      case 'CREATE_USER':
        return usersService.createUser(actor, command.input);
      case 'CREATE_SITE':
        return organization.createSite(actor, command.input);
      case 'SET_SITE_CARTON_ACTIVATION':
        return organization.setSiteCartonSalesActivation(actor, command.input);
      case 'TOGGLE_USER_ACTIVE':
        return usersService.toggleUserActive(actor, command.input.userId);
      case 'UPDATE_ORGANIZATION_SETTINGS':
        return organization.updateFiscalSettings(actor, command.input);
    }
  })();

  if (!result.ok) return result;
  return ok(result.data as CommandData);
}
