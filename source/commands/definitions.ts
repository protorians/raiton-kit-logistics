import {RaitonCommand} from "raiton/core"
import type {Command} from "commander"
import {KitLogisticsCliService, type CliResult} from "../cli/service.ts"

function emit(result: CliResult, options: Record<string, any> = {}): void {
  if (result.data !== undefined) {
    if (options.json || options.ci) {
      const payload = Array.isArray(result.data)
        ? {code: result.code, data: result.data}
        : {
            code: result.code,
            ...((result.data && typeof result.data === "object") ? result.data as object : {result: result.data}),
            ...(result.message ? {message: result.message} : {}),
          }
      process.stdout.write(`${JSON.stringify(payload)}\n`)
    } else if (result.message) {
      process.stdout.write(`${result.message}\n`)
    } else if (typeof result.data === "string") {
      process.stdout.write(`${result.data}\n`)
    } else {
      process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`)
    }
  } else if (result.message) {
    if (options.json || options.ci) process.stdout.write(`${JSON.stringify({code: result.code, message: result.message})}\n`)
    else process.stdout.write(`${result.message}\n`)
  }
  process.exitCode = result.code
}

export abstract class KitLogisticsDomainCommand extends RaitonCommand {
  protected readonly service: KitLogisticsCliService

  constructor(cli: Command, workdir: string, appdir = "") {
    super(cli, workdir, appdir)
    this.service = new KitLogisticsCliService(workdir)
  }

  protected get logisticsParent(): Command {
    const existing = this.cli.commands.find(command => command.name() === "kit-logistics")
    if (existing) return existing
    return this.cli
      .command("kit-logistics")
      .description("Logistique : expéditions, transporteurs, tracking, tournées, entrepôt, POD et ETA (@raiton/kit-logistics)")
  }

  protected define(parent: Command, name: string, description: string, configure: (command: Command) => void): Command {
    const existing = parent.commands.find(command => command.name() === name)
    if (existing) {
      if ((existing as any).__raitonKitLogisticsCommand) return existing
      const index = parent.commands.indexOf(existing)
      if (index >= 0) (parent.commands as Command[]).splice(index, 1)
    }
    const command = parent.command(name).description(description)
    ;(command as any).__raitonKitLogisticsCommand = true
    configure(command)
    return command
  }

  protected options(command: any): Record<string, any> {
    if (command && typeof command.opts === "function") return command.opts()
    return command && typeof command === "object" ? command : {}
  }

  protected async done(result: CliResult | Promise<CliResult>, options: Record<string, any> = {}): Promise<void> {
    emit(await result, options)
  }
}

export class KitLogisticsCommand extends KitLogisticsDomainCommand {
  readonly name = "kit-logistics"
  readonly description = "Logistique : expéditions, transporteurs, tracking, tournées, entrepôt, POD et ETA (@raiton/kit-logistics)"
  readonly version = "0.1.0-beta.2"

  register(): void {
    const logistics = this.logisticsParent

    this.define(logistics, "init", "Initialise @raiton/kit-logistics dans une application Raiton", command => {
      command
        .option("--capabilities <liste>", "Capacités séparées par des virgules")
        .option("--default-carrier <code>", "Transporteur par défaut", "fake")
        .option("--mode <mode>", "single, multi", "single")
        .option("--adapter <nom>", "Adaptateur (memory)", "memory")
        .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic")
        .option("--dialect <dialect>", "postgres, mysql, sqlite", "postgres")
        .option("--directory <dir>", "Répertoire de persistance", "source/database")
        .option("--prefix <prefix>", "Préfixe des tables", "")
        .option("--dry-run", "Aucune écriture")
        .option("--yes", "Mode non interactif")
        .option("--force", "Remplace la configuration existante")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.init(this.options(cmd)), this.options(cmd)))
    })

    this.define(logistics, "seed", "Charge des expéditions et tournées de démonstration", command => {
      command
        .option("--tenant <id>", "Tenant des données de démonstration")
        .option("--reset", "Réinitialise les données de démonstration (destructif)")
        .option("--dry-run", "Aucune écriture")
        .option("--yes", "Confirme les opérations destructrices")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.seed(this.options(cmd)), this.options(cmd)))
    })

    this.define(logistics, "doctor", "Diagnostique transporteurs, tracking, preuves, stocks et migrations", command => {
      command
        .option("--json", "Sortie JSON")
        .option("--ci", "Sortie CI")
        .action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
    })

    this.define(logistics, "capabilities", "Liste les capacités et leur disponibilité", command => {
      command
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.capabilities(this.options(cmd)), this.options(cmd)))
    })

    this.define(logistics, "generate", "Génère le schéma SQL, les tables et le squelette d'adaptateur", command => {
      command
        .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic", "generic")
        .option("--dialect <dialect>", "postgres, mysql, sqlite", "postgres")
        .option("--out <dir>", "Répertoire de sortie", "source/database")
        .option("--prefix <prefix>", "Préfixe des tables", "")
        .option("--manifest <fichier>", "Manifeste de persistance")
        .option("--dry-run", "Aucune écriture")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.generate(this.options(cmd)), this.options(cmd)))
    })

    this.define(logistics, "shipment", "Crée, lit, liste, étiquette ou annule une expédition", command => {
      command
        .option("--action <action>", "list, create, get, label, cancel", "list")
        .option("--id <id>", "Identifiant de l'expédition")
        .option("--file <fichier>", "Expédition JSON (fichier ou JSON inline)")
        .option("--input <json>", "Expédition JSON inline")
        .option("--reason <motif>", "Motif d'annulation")
        .option("--tenant <id>", "Tenant")
        .option("--actor-id <id>", "Acteur")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => {
          const opts = this.options(cmd)
          return this.done(this.service.shipment({...opts, shipmentId: opts.shipmentId ?? opts.id}), opts)
        })
    })

    this.define(logistics, "track", "Ingère un événement ou lit la timeline de suivi", command => {
      command
        .option("--action <action>", "timeline, ingest", "timeline")
        .option("--shipment-id <id>", "Expédition")
        .option("--tracking-number <numéro>", "Numéro de suivi")
        .option("--event <json>", "Événement JSON inline")
        .option("--file <fichier>", "Événement JSON (fichier)")
        .option("--tenant <id>", "Tenant")
        .option("--actor-id <id>", "Acteur")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.track(this.options(cmd)), this.options(cmd)))
    })

    logistics.action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
  }
}

export default KitLogisticsCommand
