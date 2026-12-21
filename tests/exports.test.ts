import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {resolveArtifacts} from "raiton/core"
import * as logistics from "../source/index.ts"
import * as artifacts from "../source/artifacts.ts"

const packageRoot = path.join(import.meta.dir, "..")

describe("package manifest and exports", () => {
  it("declares the package metadata, bin, exports, files and optional peers", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf-8"))
    expect(packageJson.name).toBe("@raiton/kit-logistics")
    expect(packageJson.version).toBe("0.1.0-beta.1")
    expect(packageJson.bin["raiton-kit-logistics"]).toBe("source/bin/index.ts")
    expect(packageJson.raiton?.artifacts).toBe("./source/artifacts.ts")
    expect(packageJson.raiton?.cli).toBe("./main.console.ts")
    expect(packageJson.dependencies.commander).toBe("^14.0.2")
    expect(packageJson.files).toContain("source")
    expect(packageJson.files).toContain("README.md")
    expect(packageJson.files).toContain("README.fr.md")
    const peers = ["@raiton/realtime", "@raiton/search", "@raiton/notify", "@raiton/workflow", "@raiton/storage", "@raiton/compliance", "@raiton/vault", "@raiton/auth", "@raiton/studio", "@raiton/agents", "@raiton/ai"]
    for (const peer of peers) {
      expect(packageJson.peerDependencies[peer]).toBeDefined()
      expect(packageJson.peerDependenciesMeta[peer]?.optional).toBe(true)
    }
    expect(logistics.PACKAGE_NAME).toBe("@raiton/kit-logistics")
    expect(logistics.PACKAGE_VERSION).toBe("0.1.0-beta.1")
  })

  it("resolves every declared export path and shipped file", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf-8"))
    for (const [subpath, target] of Object.entries(packageJson.exports)) {
      if (subpath.includes("*")) continue
      expect(fs.existsSync(path.resolve(packageRoot, String(target)))).toBe(true)
    }
    for (const file of packageJson.files) {
      expect(fs.existsSync(path.resolve(packageRoot, file))).toBe(true)
    }
    expect(fs.existsSync(path.join(packageRoot, "source/bin/index.ts"))).toBe(true)
  })

  it("never imports a local sibling package or a static optional @raiton peer", () => {
    const sourceRoot = path.join(packageRoot, "source")
    const walk = (dir: string): string[] => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
      const target = path.join(dir, entry.name)
      return entry.isDirectory() ? walk(target) : [target]
    })
    for (const file of walk(sourceRoot)) {
      const content = fs.readFileSync(file, "utf-8")
      expect(content).not.toMatch(/from\s+["']\.\.\/raiton-/)
      expect(content).not.toMatch(/from\s+["']@raiton\/(?!kit-logistics)/)
      expect(content).not.toMatch(/["'](workspace:|file:|link:|portal:)/)
    }
  })

  it("exposes the public API classes, services, contracts and constants", () => {
    expect(logistics.KitLogisticsKernel).toBeDefined()
    expect(logistics.KitLogisticsRuntime).toBeDefined()
    expect(logistics.MemoryKitLogisticsAdapter).toBeDefined()
    expect(logistics.KitLogisticsPlugin).toBeDefined()
    expect(logistics.KitLogisticsCliService).toBeDefined()
    expect(logistics.KitLogisticsCommand).toBeDefined()
    expect(logistics.DeterministicCarrierProvider).toBeDefined()
    expect(logistics.ShipmentService).toBeDefined()
    expect(logistics.CarrierService).toBeDefined()
    expect(logistics.TrackingService).toBeDefined()
    expect(logistics.RouteService).toBeDefined()
    expect(logistics.WarehouseService).toBeDefined()
    expect(logistics.PodService).toBeDefined()
    expect(logistics.EtaService).toBeDefined()
    expect(logistics.LogisticsResource).toBeDefined()
    expect(logistics.Classified).toBeDefined()
    expect(logistics.Auditable).toBeDefined()
    expect(logistics.LOGISTICS_ERRORS.QUOTA_EXCEEDED.code).toBe("LOGISTICS_QUOTA_EXCEEDED")
    expect(logistics.CANONICAL_ENTITIES.length).toBeGreaterThanOrEqual(12)
    expect(Object.values(logistics.LOGISTICS_HTTP_CONTRACTS).length).toBeGreaterThan(20)
    expect(Object.values(logistics.LOGISTICS_EVENTS).length).toBeGreaterThan(15)
    expect(logistics.LOGISTICS_AGENT_TOOLS.map(tool => tool.name)).toEqual([
      "logistics.shipment",
      "logistics.track",
      "logistics.route",
      "logistics.pod",
    ])
  })

  it("mounts plugin, controller and MCP server through the artifact bridge", () => {
    expect(artifacts.KitLogisticsPlugin).toBeDefined()
    expect(typeof artifacts.kitLogisticsHealth).toBe("function")
    expect(artifacts.LogisticsController).toBeDefined()
    expect(artifacts.LogisticsMcpServer).toBeDefined()
    expect(artifacts.LogisticsGraphQLResolver).toBeDefined()
    const resolved = resolveArtifacts(artifacts)
    expect(resolved.find(artifact => artifact.name === "KitLogisticsPlugin")?.kind).toBe("plugin")
    expect(resolved.find(artifact => artifact.name === "LogisticsController")?.kind).toBe("controller")
    expect(resolved.find(artifact => artifact.name === "LogisticsMcpServer")?.kind).toBe("mcp")
  })

  it("collects resource, classification and audit decorators metadata", () => {
    @logistics.LogisticsResource({capability: "pod", sensitive: true})
    class DeliveryProof {
      @logistics.Classified("pii", {retentionDays: 30})
      recipientName!: string
    }
    expect(logistics.resourceMetadata(DeliveryProof)?.capability).toBe("pod")
    expect(logistics.resourceMetadata(DeliveryProof)?.sensitive).toBe(true)
    expect(logistics.classifiedFields(DeliveryProof).recipientName.classification).toBe("pii")
    expect(logistics.classifiedFields(DeliveryProof).recipientName.retentionDays).toBe(30)
  })
})
