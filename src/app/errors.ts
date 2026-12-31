import { AccountSignInError } from "../data/business-account.ts";
import type { SignInFailure } from "../data/business-account.ts";
import { StorageWriteError } from "../data/pos-store.ts";
import { CommandRejectedError } from "../domain/commands.ts";
import { CUSTOMER_FIELD_LABELS } from "../domain/order-header.ts";
import type { CustomerField } from "../domain/order-header.ts";
import { OrderError } from "../domain/order.ts";
import { PaymentRejectedError } from "../domain/payment.ts";
import type { DraftConflict } from "./draft.ts";

const ARTICLES: Record<CustomerField, string> = {
  name: "el",
  phone: "el",
  address: "la",
};

function listInSpanish(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`;
}

function missingCustomerDataMessage(fields: readonly string[]): string {
  const named = fields
    .filter((field): field is CustomerField => field in ARTICLES)
    .map((field) => `${ARTICLES[field]} ${CUSTOMER_FIELD_LABELS[field]}`);
  if (named.length === 0) return REJECTIONS["missing-customer-data"];
  const verb = named.length === 1 ? "Falta" : "Faltan";
  return `${verb} ${listInSpanish(named)}`;
}

const REJECTIONS: Record<CommandRejectedError["reason"], string> = {
  "not-allowed": "Tu usuario no tiene permiso para esta acción.",
  "empty-order": "Agrega al menos un producto.",
  "order-closed": "Esta cuenta ya fue cobrada y no se puede modificar.",
  "order-cancelled": "Esta cuenta está cancelada y no se puede modificar.",
  "reason-required": "Escribe el motivo.",
  "invalid-cancel-quantity":
    "Elige una cantidad que ya se haya enviado a cocina.",
  "last-line": "La cuenta no puede quedar vacía. Cancela la cuenta completa.",
  "sale-not-closed":
    "Esta cuenta aún no se cobra. Cancélala desde Cuentas abiertas.",
  "sale-voided": "Esta venta ya está anulada.",
  "account-changed":
    "Esta cuenta cambió en otra pantalla. Ábrela de nuevo desde Cuentas abiertas. Si tenías cambios sin guardar, anótalos: se pierden al abrirla.",
  "unknown-order": "No se encontró la cuenta.",
  "table-required": "Elige una mesa.",
  "table-unavailable": "Esa mesa no está disponible.",
  "invalid-table-count": "La cantidad de mesas debe estar entre 0 y 99.",
  "missing-customer-data": "Faltan datos del cliente",
  "sent-to-kitchen":
    "Lo que ya se envió a cocina no se puede quitar ni cambiar desde aquí.",
  "nothing-new": "No hay productos nuevos que enviar a cocina.",
  "unknown-comanda": "No se encontró la comanda.",
  "comanda-finished": "Esta comanda ya fue entregada.",
  "comanda-cancelled": "Esta comanda está cancelada.",
  "comanda-not-cancelled": "Esta comanda no está cancelada.",
  "already-acknowledged": "Esta cancelación ya se confirmó.",
  "cancellation-changed":
    "La cancelación de esta comanda cambió. Revísala y vuelve a confirmar.",
  "invalid-preparation-step": "La comanda cambió; revisa su estado.",
  "pending-balance": "El pago no cubre el total a liquidar.",
  "invalid-tip": "La propina no es válida.",
  "invalid-price": "Escribe un precio mayor a $0.00.",
  "unknown-product": "No se encontró el producto.",
  "invalid-name": "Escribe el nombre del producto.",
  "unknown-category": "Elige una categoría.",
  "invalid-sku": "El SKU solo lleva números.",
  "duplicate-sku": "Ya existe un producto con ese SKU.",
  "duplicate-product-name": "Ya existe un producto con ese nombre.",
  "invalid-category-name": "Escribe el nombre de la categoría.",
  "duplicate-category": "Ya existe una categoría con ese nombre.",
  "invalid-move": "No se puede mover más.",
  "unknown-modifier-group": "No se encontró el grupo.",
  "unknown-option": "No se encontró la opción.",
  "invalid-option-name": "Escribe el nombre de la opción.",
  "duplicate-option": "Ya existe una opción con ese nombre en el grupo.",
  "invalid-option-price": "Escribe un precio de $0.00 o más.",
  "group-needs-option":
    "Un grupo obligatorio necesita al menos una opción visible.",
  "invalid-group-name": "Escribe el nombre del grupo.",
  "duplicate-group": "Ya existe un grupo con ese nombre.",
  "invalid-group-limits": "Revisa el mínimo y el máximo del grupo.",
  "repeated-group": "Un grupo solo se puede asignar una vez.",
  "invalid-user-name": "Escribe el nombre del usuario.",
  "invalid-pin": "El PIN debe tener 4 dígitos.",
  "duplicate-pin": "Ese PIN ya está en uso.",
  "duplicate-user": "Ese usuario ya existe.",
  "unknown-user": "No se encontró el usuario.",
  "last-admin": "Debe quedar al menos un Admin activo.",
  "admin-registered": "Este dispositivo ya tiene un Admin. Entra con tu PIN.",
  "unknown-review": "No se encontró la operación en revisión.",
  "already-reviewed": "Esto ya se marcó como revisado.",
};

const DRAFT_CONFLICTS: Record<DraftConflict, string> = {
  "changed-elsewhere": REJECTIONS["account-changed"],
  "unsaved-changes":
    "Esta cuenta tiene cambios sin guardar. Guárdala o deja de editarla antes de cancelarla.",
  "unsaved-removals":
    "Quitaste partidas sin guardar y la cuenta quedaría vacía. Guarda la cuenta antes de cancelar esta partida.",
  "unsaved-additions":
    "Hay productos nuevos sin guardar. Guarda la cuenta antes de cancelar esta partida.",
};

export function draftConflictMessage(conflict: DraftConflict): string {
  return DRAFT_CONFLICTS[conflict];
}

const SIGN_IN_FAILURES: Record<SignInFailure, string> = {
  "wrong-credentials": "Correo o contraseña incorrectos.",
  offline: "Sin conexión. Para iniciar sesión necesitas internet.",
  "not-configured": "Falta conectar Karma con Supabase. Avisa a soporte.",
  "other-account": "Esa no es la cuenta de este dispositivo.",
  "team-not-received":
    "No se pudo recibir a tu equipo. Revisa tu conexión e intenta de nuevo.",
  unavailable: "No se pudo iniciar sesión. Intenta de nuevo en un momento.",
};

export function signInMessage(error: unknown): string {
  return SIGN_IN_FAILURES[
    error instanceof AccountSignInError ? error.reason : "unavailable"
  ];
}

export function errorMessage(error: unknown): string {
  if (error instanceof CommandRejectedError) {
    if (error.reason === "missing-customer-data") {
      return missingCustomerDataMessage(error.fields);
    }
    return REJECTIONS[error.reason];
  }
  if (error instanceof OrderError && error.reason === "product-unavailable") {
    return "Este producto ya no está a la venta.";
  }
  if (error instanceof PaymentRejectedError) {
    return error.reason === "only-cash-gives-change"
      ? "Sólo el efectivo puede exceder el total; con tarjeta o transferencia cobra el importe exacto."
      : "Captura un importe mayor a $0.00.";
  }
  if (error instanceof StorageWriteError) {
    return "No se pudo guardar en este dispositivo. La operación no se registró; intenta de nuevo.";
  }
  return "Ocurrió un error inesperado. La operación no se registró.";
}
