import "reflect-metadata"
import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {Plugin} from "raiton/framework"
import {Application, EventBus, RaitonConfig, type PluginScope} from "raiton/core"
import type {
  KitLogisticsAdapter,
  LogisticsConfigInput,
  LogisticsHealthReport,
  LogisticsHooks,
} from "./types.ts"
import {MemoryKitLogisticsAdapter} from "./adapters/memory.ts"
import {CONTRACT_VERSION, loadProjectConfig, resolveLogisticsConfig} from "./config.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "./errors.ts"
import {findLogisticsEvent, LOGISTICS_EVENTS} from "./events.ts"
import {
  createKitLogisticsKernel,
  getKitLogisticsAdapter,
  getKitLogisticsKernel,
  hasProvidedKitLogisticsAdapter,
  KitLogisticsKernel,
  KitLogisticsRuntime,
  setKitLogisticsAdapter,
} from "./kernel.ts"

const installedScopes = new WeakSet<object>()

async function moduleConfig(project: Record<string, any>): Promise<LogisticsConfigInput> {
  const root = project.kitLogistics ?? project.logistics ?? {}
  const nested = root.module ?? project.kitLogisticsModule ?? {}
  const inline = {...root}
  delete inline.enabled
  delete inline.module
  delete inline.adapter
  delete inline.hooks
  const adapter = root.adapter
  if (adapter && typeof adapter === "object" && typeof adapter.transaction === "function") {
    setKitLogisticsAdapter(adapter as KitLogisticsAdapter)
  }
  const fileConfig = await loadProjectConfig(process.cwd())
  return {...fileConfig, ...inline, ...nested} as LogisticsConfigInput
}

async function generatedAdapter(
  config: ReturnType<typeof resolveLogisticsConfig>,
  project: Record<string, any>,
): Promise<KitLogisticsAdapter | undefined> {
  const orm = config.persistence.orm
  if (!orm) return undefined
  const candidates = [
    path.join("source", "kit-logistics", "persistence", String(orm), "adapter.ts"),
    path.join(config.persistence.directory, "kit-logistics", "persistence", String(orm), "adapter.ts"),
    path.join(config.persistence.directory, "adapter.ts"),
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    try {
      const module = await import(pathToFileURL(path.resolve(candidate)).href)
      const factoryName = Object.keys(module).find(key => /^create.*LogisticsAdapter$/.test(key))
      const token = (typeof project.orm === "string" ? project.orm : project.orm?.token) ?? orm
      const provider = Application.container.get(token) as any
      const db = provider?.db ?? provider?.client ?? provider?.connection ?? provider
      if (module.default && typeof module.default.transaction === "function") return module.default as KitLogisticsAdapter
      if (factoryName && typeof module[factoryName] === "function") {
        if (!db) throw new Error(`Le provider ORM "${token}" est introuvable dans le conteneur.`)
        const adapter = module[factoryName](db)
        if (adapter && typeof adapter.transaction === "function") return adapter as KitLogisticsAdapter
      }
      throw new Error(`Le fichier ${candidate} n'expose pas de fabrique d'adaptateur.`)
    } catch (error: any) {
      throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_INCOMPLETE, {
        file: candidate,
        message: error?.message ?? String(error),
        hint: "Générez l'adaptateur ORM et vérifiez le token du provider.",
      })
    }
  }
  return undefined
}

/**
 * Idempotent module plugin. It configures the logistics kernel, advertises the
 * module in the request scope, publishes lifecycle events and relies on the
 * Raiton host for routing, queues, events and scheduling.
 */
@Plugin({name: "raiton-kit-logistics"})
export class KitLogisticsPlugin {
  async setup(scope: PluginScope): Promise<void> {
    if (scope && typeof scope === "object") {
      if (installedScopes.has(scope)) return
      installedScopes.add(scope)
    }
    const project = RaitonConfig.toObject() as Record<string, any>
    const root = project.kitLogistics ?? project.logistics ?? {}
    const input = await moduleConfig(project)
    const config = resolveLogisticsConfig(input)
    const enabled = Boolean(root.enabled)
    const configuredAdapter = await generatedAdapter(config, project)
    if (!configuredAdapter && config.persistence.orm && process.env.NODE_ENV === "production" && !root.adapter && !hasProvidedKitLogisticsAdapter()) {
      throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_MISSING, {
        orm: config.persistence.orm,
        hint: "Générez l'adaptateur ou fournissez-le via kitLogistics.adapter / setKitLogisticsAdapter().",
      })
    }
    const adapter = configuredAdapter ?? getKitLogisticsAdapter()
    const hooks: LogisticsHooks = root.hooks ?? {}
    const kernel = await createKitLogisticsKernel(input, {
      adapter,
      hooks,
      env: process.env,
      validateSecrets: enabled,
      workdir: process.cwd(),
      emit: async (name, payload, context) => {
        const definition = findLogisticsEvent(name)
        if (!definition) return
        try {
          const bus = (EventBus as any).current
          if (!bus || typeof bus.publish !== "function") return
          await bus.publish(definition, payload, {
            correlationId: context?.correlationId ?? undefined,
          })
        } catch {
          // The host event bus may not be configured outside a full Raiton app.
        }
      },
    })
    await kernel.emit("LogisticsInstallationCompleted", {
      mode: config.mode,
      capabilities: config.capabilities,
      adapter: kernel.adapter.name,
      defaultCarrier: config.defaultCarrier,
      contractVersion: CONTRACT_VERSION,
    }, {actorId: "system"})

    if (typeof (scope as any).use === "function") {
      ;(scope as any).use(async ({context, next}: any) => {
        context.state.kitLogisticsModule = {
          name: "@raiton/kit-logistics",
          capabilities: config.capabilities,
          adapter: kernel.adapter.name,
          defaultCarrier: config.defaultCarrier,
        }
        return next()
      })
    }
    scope.addHook("onStart", async () => {
      await kernel.emit("LogisticsStarted", {
        capabilities: config.capabilities,
        adapter: kernel.adapter.name,
        defaultCarrier: config.defaultCarrier,
      }, {})
    })
  }
}

export async function kitLogisticsHealth(
  kernel: KitLogisticsKernel | null = KitLogisticsRuntime.current ?? getKitLogisticsKernel(),
): Promise<LogisticsHealthReport> {
  if (!kernel) {
    return {
      status: "unhealthy",
      mode: "single",
      adapter: "none",
      adapterVersion: "none",
      capabilities: [],
      contractVersion: CONTRACT_VERSION,
      migrations: {applied: 0, pending: ["kernel"]},
      counts: {
        shipments: 0,
        carriers: 0,
        trackingEvents: 0,
        routes: 0,
        warehouses: 0,
        inventory: 0,
        pods: 0,
        etas: 0,
      },
      checks: [{
        name: "kernel",
        status: "fail",
        message: "Kernel logistique non configuré",
        remediation: "Montez KitLogisticsPlugin ou appelez KitLogisticsRuntime.use(kernel).",
      }],
    }
  }
  return kernel.health()
}

export {LOGISTICS_EVENTS, MemoryKitLogisticsAdapter, setKitLogisticsAdapter}
