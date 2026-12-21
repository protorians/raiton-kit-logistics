import "reflect-metadata"
import type {CapabilityId} from "./types.ts"

const RESOURCE = Symbol.for("@raiton/kit-logistics:resource")
const CLASSIFIED = Symbol.for("@raiton/kit-logistics:classified")
const AUDITABLE = Symbol.for("@raiton/kit-logistics:auditable")

export interface LogisticsResourceOptions {
  capability: CapabilityId
  tenantScoped?: boolean
  sensitive?: boolean
  audit?: boolean
}

export interface LogisticsResourceMetadata extends LogisticsResourceOptions {
  name: string
}

/** Declare a class as a logistics resource with capability and tenancy metadata. */
export function LogisticsResource(options: LogisticsResourceOptions): ClassDecorator {
  return (target) => {
    const metadata: LogisticsResourceMetadata = {
      name: target.name,
      tenantScoped: true,
      sensitive: false,
      audit: true,
      ...options,
    }
    Reflect.defineMetadata(RESOURCE, metadata, target)
  }
}

export function resourceMetadata(target: Function): LogisticsResourceMetadata | undefined {
  return Reflect.getMetadata(RESOURCE, target)
}

export type Classification = "public" | "internal" | "pii" | "sensitive" | "secret"

export interface ClassifiedMetadata {
  property: string
  classification: Classification
  retentionDays?: number
}

/** Declare a field as classified so events, logs and Studio can mask it. */
export function Classified(classification: Classification, options: {retentionDays?: number} = {}): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    if (typeof propertyKey !== "string") return
    const fields = {...(Reflect.getMetadata(CLASSIFIED, target.constructor) ?? {})}
    fields[propertyKey] = {property: propertyKey, classification, ...options}
    Reflect.defineMetadata(CLASSIFIED, fields, target.constructor)
  }
}

export function classifiedFields(target: Function): Record<string, ClassifiedMetadata> {
  return {...(Reflect.getMetadata(CLASSIFIED, target) ?? {})}
}

/** Convenience decorator marking a class or field as tenant scoped. */
export function TenantScoped(): ClassDecorator & PropertyDecorator {
  return ((target: any, propertyKey?: string | symbol) => {
    const key = propertyKey ?? Symbol.for("@raiton/kit-logistics:tenant-scoped")
    Reflect.defineMetadata(key, true, propertyKey ? target.constructor : target)
  }) as ClassDecorator & PropertyDecorator
}

export interface AuditableMetadata {
  action: string
  resource?: string
}

/** Declare the audit action associated with a handler method. */
export function Auditable(action: string, options: {resource?: string} = {}): MethodDecorator {
  return (target, propertyKey) => {
    Reflect.defineMetadata(AUDITABLE, {action, resource: options.resource}, target.constructor, propertyKey)
  }
}

export function auditableMetadata(target: Function, propertyKey: string | symbol): AuditableMetadata | undefined {
  return Reflect.getMetadata(AUDITABLE, target, propertyKey)
}
