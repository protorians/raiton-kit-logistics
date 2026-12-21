# @raiton/kit-logistics — Kit logistique

[English](./README.md) | **Français**

> Expéditions, transporteurs, tracking, tournées, entrepôt, preuve de livraison et ETA.

**Famille** : Domain Kits  
**Framework cible** : Raiton `6.22.0-beta.48`  
**Version courante** : `0.1.0-beta.1`

## Démarrage rapide

```bash
bun add @raiton/kit-logistics raiton
export LOGISTICS_SIGNING_KEY="change-me-in-production"
bun raiton kit-logistics init --capabilities shipments,carriers,tracking,routes,warehouse,pod,eta
bun raiton kit-logistics doctor --json
```

```ts
import {MemoryKitLogisticsAdapter, createKitLogisticsKernel} from "@raiton/kit-logistics"

const kernel = await createKitLogisticsKernel(
  {capabilities: ["shipments", "carriers", "tracking", "pod", "eta"]},
  {
    adapter: new MemoryKitLogisticsAdapter(),
    signingKey: process.env.LOGISTICS_SIGNING_KEY,
  },
)

const shipment = await kernel.shipments.create({
  sender: {line1: "10 rue de l'Expédition", city: "Paris", postalCode: "75010", country: "FR"},
  recipient: {line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002", country: "FR"},
  parcels: [{weightKg: 2, dimensions: {lengthCm: 30, widthCm: 20, heightCm: 15}}],
}, {actorId: "seller-1"})

const labeled = await kernel.shipments.generateLabel(shipment.id, {actorId: "seller-1"})
await kernel.tracking.ingest({
  shipmentId: shipment.id,
  eventId: "evt-1",
  sequence: 1,
  status: "delivered",
  source: "webhook",
}, {actorId: "carrier-webhook"})
```

Dans une application Raiton, montez le Bolt via l'**Artifact Bridge** : `package.json` déclare
`"raiton": { "artifacts": "./source/artifacts.ts", "cli": "./main.console.ts" }`. Le consommateur
n'enregistre ni routes, ni jobs, ni outils MCP à la main.

## Rôle

`@raiton/kit-logistics` assemble une verticale logistique : expéditions et colis, contrats
transporteur, timelines de suivi idempotentes, tournées de livraison, inventaire et mouvements
d'entrepôt, preuve de livraison signée et ETA avec alertes de retard. Il orchestre les primitives
Raiton (événements, CQRS, files, contrats, MCP, Studio, gardes d'authentification) sans les
réimplémenter.

Ce n'est **pas** un TMS/WMS complet, ni un transporteur, ni un système de géolocalisation, ni un ERP,
ni un fork de `@raiton/search`, `@raiton/notify` ou `@raiton/workflow`. Les peers optionnels ne sont
consommés que via des hooks injectés ; le cœur ne les importe jamais statiquement.

## Capacités

| Capacité | Description | Dépend de |
|---|---|---|
| `foundation` | Noyau, configuration validée, adaptateur, plugin, diagnostic, CLI. | — |
| `shipments` | Expéditions, colis, adresses, options, statuts et étiquettes de test déterministes. | foundation |
| `carriers` | Contrats transporteur, services, capacités, tarifs, fournisseurs d'étiquettes/tracking et refus des transporteurs désactivés. | shipments |
| `tracking` | Événements de suivi idempotents, ingestion webhook/import, timeline ordonnée et transitions de statut. | shipments |
| `routes` | Tournées, véhicules, chauffeurs, arrêts, optimisation déterministe, cycle de vie et exceptions. | shipments |
| `warehouse` | Entrepôts, emplacements, stock, réception/rangement/transfert/préparation/emballage/expédition, inventaires, ajustements et stock bas. | shipments |
| `pod` | Preuve de livraison avec signature, référence photo, horodatage, signature HMAC/vault, vérification et contestation. | tracking |
| `eta` | Estimation d'arrivée avec confiance, détection de retard vs fenêtre promise, alertes, notifications et historique. | tracking |

Les capacités acceptent le nom canonique, un alias (`expeditions`, `wms`, `proof`, …) ou un code à
3 chiffres (`001`–`008`). `foundation` est implicite. Une dépendance manquante échoue en mode fermé
avec `LOGISTICS_CAPABILITY_DEPENDENCY` ; une capacité inconnue lève `LOGISTICS_CAPABILITY_UNKNOWN`.
Une capacité désactivée lève `LOGISTICS_CAPABILITY_DISABLED` et ne monte ni route, ni table, ni
commande, ni job, ni outil MCP.

## Répartition des responsabilités avec Raiton

- **Kit** : modèle métier, validation, isolation multi-tenant, machines à états, étiquettes et
  fournisseurs de test déterministes, piste d'audit, contrôle des capacités, quotas, contrat
  d'adaptateur et diagnostic de santé.
- **Raiton** : routeur HTTP, gardes/scopes d'authentification, bus CQRS, événements, files/scheduler,
  configuration, conteneur, GraphQL, runtime MCP, Studio et collecte CLI.
- **Peers optionnels** : `@raiton/realtime` (diffusion tracking/ETA), `@raiton/search` (index des
  expéditions), `@raiton/notify` (notifications statut/retard), `@raiton/workflow`
  (exceptions/litiges/retards), `@raiton/storage` (photos POD), `@raiton/compliance`
  (rétention/preuves), `@raiton/vault` (signatures POD), `@raiton/auth`, `@raiton/studio`,
  `@raiton/agents`, `@raiton/ai` — tous optionnels et injectés via `LogisticsHooks`.

## Configuration

`raiton-kit-logistics.config.json` (ou `raiton-logistics.config.json`, ou `raiton.config.ts` sous
`kitLogistics` / `logistics`) est validé au démarrage. Les valeurs par défaut incluent :

- `defaultCarrier: "fake"`, `defaultService: "standard"` (un transporteur factice déterministe est
  enregistré automatiquement quand `carriers` est actif).
- `parcels` : poids max 30 kg, dimensions max 120×80×80 cm, 50 colis par expédition.
- `tracking` : rétention 90 jours, périmé après 24 h, déduplication activée.
- `eta` : vitesse moyenne 50 km/h, manutention 15 min, confiance 0.7, seuil de retard 30 min,
  fenêtres optimiste 0.9 / pessimiste 1.25.
- `routes` : 50 arrêts, 1000 kg, 480 min, optimiseur déterministe `nearest`.
- `warehouse` : emplacements par défaut `RECEIVING`, `STORAGE`, `PICKING`, `SHIPPING`, seuil de stock
  bas 5.
- `quotas` : 5000 expéditions et 1000 tournées par tenant, 500 événements de suivi par expédition.
- `persistence` : dialecte `postgres`, répertoire `source/database`, manifeste
  `.raiton/kit-logistics-manifest.json`.
- Secrets : `LOGISTICS_SIGNING_KEY` (requis pour le repli HMAC POD et la validation fail-closed du
  plugin) et `LOGISTICS_WEBHOOK_SECRET` (optionnel sauf si `secrets.requireWebhookSecret` est activé).

## Surfaces

- **REST** : `LogisticsController` sous `/logistics`, health-check public, routes protégées JWT avec
  scopes `logistics:shipment`, `logistics:track`, `logistics:route`, `logistics:pod`,
  `logistics:write`, `logistics:read`.
- **CQRS** : un contrat commande/requête et un handler par action, partagés par toutes les surfaces.
- **GraphQL** : `LogisticsGraphQLResolver` optionnel et gardé, déléguant aux mêmes services.
- **MCP** : `logistics.shipment` (`logistics:shipment`), `logistics.track` (`logistics:track`),
  `logistics.route` (`logistics:route`), `logistics.pod` (`logistics:pod`).
- **Agents** : `LOGISTICS_AGENT_TOOLS`, adaptateurs fins sans couplage LLM.
- **Studio** : `LOGISTICS_STUDIO_RESOURCES` générées depuis les contrats publics.
- **CLI** : `raiton kit-logistics init|seed|doctor|capabilities|generate|shipment|track` avec sortie
  lisible, `--json`, `--dry-run`, `--force`, confirmation destructive et codes de sortie `0` succès,
  `1` refus/client, `2` échec serveur/config.
- **Jobs** : `planKitLogisticsJobs(config)` filtre polling tracking, rafraîchissement ETA,
  optimisation de tournée, synchronisation entrepôt, rétention POD et notifications de livraison par
  capacité active, avec clés de déduplication, retries et DLQ.
- **Persistance** : `KitLogisticsAdapter` agnostique ORM avec repositories + transaction sérialisée ;
  `MemoryKitLogisticsAdapter` pour tests/démos ; `planPersistence` / `writePersistence` génèrent SQL
  multi-dialecte, tables et squelettes Prisma/Drizzle/TypeORM/Kysely/Sequelize/generic.

## Implémentation livrée

- `source/types.ts` — capacités, entités, configuration, adaptateur, hooks, santé et contrats de
  fournisseur.
- `source/errors.ts` — catalogue français stable `LOGISTICS_*` avec statut HTTP et liens de doc.
- `source/config.ts` — défauts, normalisation/validation des dépendances de capacités, bornes,
  secrets, lecture/écriture du fichier de config, migrations en attente.
- `source/adapters/memory.ts`, `source/adapters/carriers.ts` — adaptateur mémoire et fournisseur
  transporteur factice déterministe / générateur d'étiquettes de test.
- `source/services/` — expéditions, transporteurs, tracking, tournées, entrepôt, POD, ETA, helpers
  de désinfection.
- `source/events.ts`, `source/kernel.ts`, `source/plugin.ts` — événements typés de cycle de vie,
  noyau/runtime, hooks, audit, santé et plugin idempotent.
- `source/cqrs/`, `source/http/`, `source/controllers/`, `source/mcp/`, `source/graphql/`,
  `source/agents/`, `source/studio/` — surfaces schema-first.
- `source/jobs.ts`, `source/persistence/`, `source/cli/`, `source/commands/`, `source/bin/`,
  `main.console.ts`, `source/decorators.ts`, `source/artifacts.ts`, `source/index.ts`.

## Documentation

- [Catalogue d'erreurs (Français)](./docs/errors.fr.md) — [Error catalogue (English)](./docs/errors.md)
- [Guide agents](./AGENTS.md) — [Résumé LLM](./llms.txt)
- [Changelog](./CHANGELOG.md)

## Tests

```bash
bun install
bun run typecheck
bun test tests
```

La suite est déterministe : horloge injectée, adaptateur mémoire, hooks/fournisseurs injectés, aucun
réseau et aucun secret réel. Elle couvre exports/manifeste/Artifact Bridge,
config/capacités/dépendances, validation fail-closed de l'adaptateur, expéditions/étiquettes/
annulation, transporteurs/tarifs/fournisseurs, idempotence/timeline/transitions tracking,
optimisation/cycle de vie des tournées, stock/mouvements entrepôt, intégrité/altération/litige POD,
retards ETA/tracking manquant, isolation multi-tenant, surfaces, CLI, jobs et SQL de persistance.

## Modes de déploiement

- **Mono-tenant** (`mode: "single"`, défaut) : les enregistrements stockent `tenantId: null` ou le
  tenant explicite de la requête.
- **Multi-tenant** (`mode: "multi"`) : le tenant est toujours résolu côté serveur ; un tenant absent
  est refusé avec `LOGISTICS_TENANT_REQUIRED` et les expéditions, suivis, tournées, entrepôts, POD et
  ETA étrangers renvoient le même refus introuvable sans révéler l'existence.
- **Persistance** : exécutez `raiton kit-logistics generate --orm <orm> --dialect <dialect>` pour
  produire le SQL et les squelettes d'adaptateur ; les migrations ne sont jamais appliquées
  automatiquement en production. Le diagnostic signale les migrations en attente avec remédiation.
- **Secrets** : `LOGISTICS_SIGNING_KEY` est obligatoire quand le plugin est activé ; un secret absent
  fait échouer le démarrage en mode fermé.

## Principes

- Mode fermé : configuration invalide, secret absent, capacité inconnue, dépendance manquante,
  adaptateur incomplet, quota dépassé et transporteur désactivé produisent des erreurs explicites et
  actionnables.
- Isolation tenant et minimisation PII : adresses masquées dans événements/journaux, secrets
  expurgés, POD jamais accessibles entre tenants.
- Cœur agnostique ORM et aucun import statique de peer optionnel.
- Chaque action possède un handler CQRS unique réutilisé par REST, GraphQL, MCP, Studio et CLI.
- Les événements sont typés, horodatés en UTC, attribuables à un acteur/tenant et désinfectés.
- Les métriques sont opt-in (`metrics.enabled`) et ne coûtent rien lorsqu'elles sont désactivées.

## Licence

MIT
