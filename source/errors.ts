/**
 * Stable public error catalogue.
 *
 * Codes never vary with the existence of a record or a tenant, and are safe to
 * expose to an API client. Messages are French by default.
 */
export interface LogisticsErrorDefinition {
  code: string
  status: number
  message: string
  docsUrl?: string
}

const DOCS = "https://github.com/protorians/raiton-kit-logistics/blob/main/docs/errors.md"

function define(code: string, status: number, message: string): LogisticsErrorDefinition {
  return {code, status, message, docsUrl: `${DOCS}#${code.toLowerCase().replace(/_/g, "-")}`}
}

export const LOGISTICS_ERRORS = {
  CONFIG_INVALID: define("LOGISTICS_CONFIG_INVALID", 500, "La configuration logistique est invalide."),
  CONFIG_EXISTS: define("LOGISTICS_CONFIG_EXISTS", 409, "La configuration logistique existe déjà."),
  CONTRACT_INCOMPATIBLE: define("LOGISTICS_CONTRACT_INCOMPATIBLE", 500, "Le contrat du module est incompatible avec cette version du runtime."),
  CAPABILITY_UNKNOWN: define("LOGISTICS_CAPABILITY_UNKNOWN", 500, "La capacité demandée est inconnue."),
  CAPABILITY_DEPENDENCY: define("LOGISTICS_CAPABILITY_DEPENDENCY", 500, "Une dépendance de capacité est manquante."),
  CAPABILITY_NOT_IMPLEMENTED: define("LOGISTICS_CAPABILITY_NOT_IMPLEMENTED", 501, "Cette capacité n'est pas encore implémentée."),
  CAPABILITY_DISABLED: define("LOGISTICS_CAPABILITY_DISABLED", 403, "Cette capacité logistique est désactivée."),
  SECRET_MISSING: define("LOGISTICS_SECRET_MISSING", 500, "Un secret requis est absent de l'environnement."),
  ADAPTER_MISSING: define("LOGISTICS_ADAPTER_MISSING", 500, "Aucun adaptateur de persistance n'est configuré."),
  ADAPTER_INCOMPLETE: define("LOGISTICS_ADAPTER_INCOMPLETE", 500, "L'adaptateur de persistance est incomplet."),
  TENANT_REQUIRED: define("LOGISTICS_TENANT_REQUIRED", 403, "Un tenant est requis pour cette opération."),
  TENANT_FORBIDDEN: define("LOGISTICS_TENANT_FORBIDDEN", 403, "Accès refusé."),
  PERMISSION_DENIED: define("LOGISTICS_PERMISSION_DENIED", 403, "Permission refusée."),
  VALIDATION_FAILED: define("LOGISTICS_VALIDATION_FAILED", 422, "La requête est invalide."),
  ADDRESS_INVALID: define("LOGISTICS_ADDRESS_INVALID", 422, "L'adresse fournie est invalide."),
  PARCEL_INVALID: define("LOGISTICS_PARCEL_INVALID", 422, "Le colis fourni est invalide."),
  SHIPMENT_NOT_FOUND: define("LOGISTICS_SHIPMENT_NOT_FOUND", 404, "Expédition introuvable."),
  SHIPMENT_INVALID: define("LOGISTICS_SHIPMENT_INVALID", 422, "L'expédition est invalide."),
  SHIPMENT_STATE: define("LOGISTICS_SHIPMENT_STATE", 409, "L'état de l'expédition ne permet pas cette opération."),
  SHIPMENT_CANCELLED: define("LOGISTICS_SHIPMENT_CANCELLED", 409, "Cette expédition est annulée."),
  QUOTA_EXCEEDED: define("LOGISTICS_QUOTA_EXCEEDED", 429, "Le quota ou le budget est dépassé."),
  CARRIER_NOT_FOUND: define("LOGISTICS_CARRIER_NOT_FOUND", 404, "Transporteur introuvable."),
  CARRIER_CONFLICT: define("LOGISTICS_CARRIER_CONFLICT", 409, "Un transporteur existe déjà avec ce code."),
  CARRIER_INVALID: define("LOGISTICS_CARRIER_INVALID", 422, "Le contrat transporteur est invalide."),
  CARRIER_DISABLED: define("LOGISTICS_CARRIER_DISABLED", 409, "Ce transporteur est désactivé."),
  CARRIER_PROVIDER_MISSING: define("LOGISTICS_CARRIER_PROVIDER_MISSING", 500, "Aucun fournisseur transporteur n'est disponible."),
  CARRIER_UNAVAILABLE: define("LOGISTICS_CARRIER_UNAVAILABLE", 503, "Le transporteur est temporairement indisponible."),
  CARRIER_SERVICE_UNAVAILABLE: define("LOGISTICS_CARRIER_SERVICE_UNAVAILABLE", 422, "Ce service transporteur ne couvre pas le colis demandé."),
  LABEL_FAILED: define("LOGISTICS_LABEL_FAILED", 502, "La génération d'étiquette a échoué."),
  TRACKING_EVENT_INVALID: define("LOGISTICS_TRACKING_EVENT_INVALID", 422, "L'événement de suivi est invalide."),
  TRACKING_UNKNOWN_SHIPMENT: define("LOGISTICS_TRACKING_UNKNOWN_SHIPMENT", 404, "Aucune expédition ne correspond à ce suivi."),
  TRACKING_OUT_OF_SEQUENCE: define("LOGISTICS_TRACKING_OUT_OF_SEQUENCE", 409, "L'événement de suivi est incohérent ou hors séquence."),
  TRACKING_NOT_FOUND: define("LOGISTICS_TRACKING_NOT_FOUND", 404, "Événement de suivi introuvable."),
  ROUTE_NOT_FOUND: define("LOGISTICS_ROUTE_NOT_FOUND", 404, "Tournée introuvable."),
  ROUTE_INVALID: define("LOGISTICS_ROUTE_INVALID", 422, "La tournée est invalide."),
  ROUTE_STATE: define("LOGISTICS_ROUTE_STATE", 409, "L'état de la tournée ne permet pas cette opération."),
  ROUTE_CAPACITY: define("LOGISTICS_ROUTE_CAPACITY", 422, "La tournée dépasse la capacité ou les contraintes déclarées."),
  STOP_NOT_FOUND: define("LOGISTICS_STOP_NOT_FOUND", 404, "Arrêt de tournée introuvable."),
  STOP_STATE: define("LOGISTICS_STOP_STATE", 409, "L'état de l'arrêt ne permet pas cette opération."),
  STOP_REORDER_INVALID: define("LOGISTICS_STOP_REORDER_INVALID", 422, "Le nouvel ordre des arrêts est invalide."),
  WAREHOUSE_NOT_FOUND: define("LOGISTICS_WAREHOUSE_NOT_FOUND", 404, "Entrepôt introuvable."),
  WAREHOUSE_LOCATION_NOT_FOUND: define("LOGISTICS_WAREHOUSE_LOCATION_NOT_FOUND", 404, "Emplacement d'entrepôt introuvable."),
  WAREHOUSE_LOCATION_CONFLICT: define("LOGISTICS_WAREHOUSE_LOCATION_CONFLICT", 409, "Un emplacement existe déjà avec ce code."),
  WAREHOUSE_INVALID: define("LOGISTICS_WAREHOUSE_INVALID", 422, "L'entrepôt est invalide."),
  WAREHOUSE_INSUFFICIENT_STOCK: define("LOGISTICS_WAREHOUSE_INSUFFICIENT_STOCK", 409, "Le stock disponible est insuffisant."),
  MOVEMENT_INVALID: define("LOGISTICS_MOVEMENT_INVALID", 422, "Le mouvement d'entrepôt est invalide."),
  MOVEMENT_NOT_FOUND: define("LOGISTICS_MOVEMENT_NOT_FOUND", 404, "Mouvement d'entrepôt introuvable."),
  POD_NOT_FOUND: define("LOGISTICS_POD_NOT_FOUND", 404, "Preuve de livraison introuvable."),
  POD_INVALID: define("LOGISTICS_POD_INVALID", 422, "La preuve de livraison est invalide."),
  POD_SHIPMENT_NOT_DELIVERED: define("LOGISTICS_POD_SHIPMENT_NOT_DELIVERED", 409, "La preuve de livraison exige une expédition ou un arrêt livré."),
  POD_DISPUTE_INVALID: define("LOGISTICS_POD_DISPUTE_INVALID", 422, "La contestation de la preuve de livraison est invalide."),
  POD_TAMPERED: define("LOGISTICS_POD_TAMPERED", 409, "L'intégrité de la preuve de livraison est compromise."),
  ETA_NOT_FOUND: define("LOGISTICS_ETA_NOT_FOUND", 404, "Estimation d'arrivée introuvable."),
  ETA_INVALID: define("LOGISTICS_ETA_INVALID", 422, "Les paramètres d'estimation d'arrivée sont invalides."),
  ETA_UNAVAILABLE: define("LOGISTICS_ETA_UNAVAILABLE", 409, "L'estimation d'arrivée ne peut pas être calculée pour cette expédition."),
  CONFIRMATION_REQUIRED: define("LOGISTICS_CONFIRMATION_REQUIRED", 422, "Confirmation explicite requise pour cette opération destructive."),
  JOB_UNKNOWN: define("LOGISTICS_JOB_UNKNOWN", 404, "Tâche planifiée inconnue."),
  RATE_LIMITED: define("LOGISTICS_RATE_LIMITED", 429, "Trop de requêtes."),
  NOT_IMPLEMENTED: define("LOGISTICS_NOT_IMPLEMENTED", 501, "Cette opération n'est pas encore implémentée."),
} as const

export type LogisticsErrorCode = (typeof LOGISTICS_ERRORS)[keyof typeof LOGISTICS_ERRORS]["code"]

export interface LogisticsErrorDetails {
  [key: string]: unknown
}

export class LogisticsError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: LogisticsErrorDetails
  readonly docsUrl?: string

  constructor(definition: LogisticsErrorDefinition, details?: LogisticsErrorDetails, message?: string) {
    const hint = details?.hint ? ` ${String(details.hint)}` : ""
    super(`${message ?? definition.message}${hint}`)
    this.name = "LogisticsError"
    this.code = definition.code
    this.status = definition.status
    this.details = details
    this.docsUrl = definition.docsUrl
  }

  toJSON(): Record<string, unknown> {
    return {
      error: true,
      name: this.name,
      code: this.code,
      status: this.status,
      message: this.message,
      ...(this.details ? {details: this.details} : {}),
      docsUrl: this.docsUrl,
    }
  }
}

export function isLogisticsError(error: unknown): error is LogisticsError {
  return error instanceof LogisticsError
    || Boolean(error && typeof error === "object" && (error as any).name === "LogisticsError" && typeof (error as any).code === "string")
}

export function logisticsErrorFor(code: string): LogisticsErrorDefinition {
  return Object.values(LOGISTICS_ERRORS).find(error => error.code === code) ?? LOGISTICS_ERRORS.NOT_IMPLEMENTED
}

export function toLogisticsError(error: unknown): LogisticsError {
  if (isLogisticsError(error)) return error
  const message = error instanceof Error ? error.message : String(error)
  return new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {message})
}
