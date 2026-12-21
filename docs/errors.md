# Error catalogue — @raiton/kit-logistics

**English** | [Français](./errors.fr.md)

Every public error is a `LogisticsError` with a stable `code`, an HTTP `status`, a French default
`message`, optional `details` and a `docsUrl` anchored on the code. Codes never vary with the
existence of a record or a tenant; foreign resources return the same not-found refusal as missing
ones. `error.toJSON()` returns `{error, name, code, status, message, details?, docsUrl}`.

| Code | HTTP | Default message |
|---|---|---|
| `LOGISTICS_CONFIG_INVALID` | 500 | La configuration logistique est invalide. |
| `LOGISTICS_CONFIG_EXISTS` | 409 | La configuration logistique existe déjà. |
| `LOGISTICS_CONTRACT_INCOMPATIBLE` | 500 | Le contrat du module est incompatible avec cette version du runtime. |
| `LOGISTICS_CAPABILITY_UNKNOWN` | 500 | La capacité demandée est inconnue. |
| `LOGISTICS_CAPABILITY_DEPENDENCY` | 500 | Une dépendance de capacité est manquante. |
| `LOGISTICS_CAPABILITY_NOT_IMPLEMENTED` | 501 | Cette capacité n'est pas encore implémentée. |
| `LOGISTICS_CAPABILITY_DISABLED` | 403 | Cette capacité logistique est désactivée. |
| `LOGISTICS_SECRET_MISSING` | 500 | Un secret requis est absent de l'environnement. |
| `LOGISTICS_ADAPTER_MISSING` | 500 | Aucun adaptateur de persistance n'est configuré. |
| `LOGISTICS_ADAPTER_INCOMPLETE` | 500 | L'adaptateur de persistance est incomplet. |
| `LOGISTICS_TENANT_REQUIRED` | 403 | Un tenant est requis pour cette opération. |
| `LOGISTICS_TENANT_FORBIDDEN` | 403 | Accès refusé. |
| `LOGISTICS_PERMISSION_DENIED` | 403 | Permission refusée. |
| `LOGISTICS_VALIDATION_FAILED` | 422 | La requête est invalide. |
| `LOGISTICS_ADDRESS_INVALID` | 422 | L'adresse fournie est invalide. |
| `LOGISTICS_PARCEL_INVALID` | 422 | Le colis fourni est invalide. |
| `LOGISTICS_SHIPMENT_NOT_FOUND` | 404 | Expédition introuvable. |
| `LOGISTICS_SHIPMENT_INVALID` | 422 | L'expédition est invalide. |
| `LOGISTICS_SHIPMENT_STATE` | 409 | L'état de l'expédition ne permet pas cette opération. |
| `LOGISTICS_SHIPMENT_CANCELLED` | 409 | Cette expédition est annulée. |
| `LOGISTICS_QUOTA_EXCEEDED` | 429 | Le quota ou le budget est dépassé. |
| `LOGISTICS_CARRIER_NOT_FOUND` | 404 | Transporteur introuvable. |
| `LOGISTICS_CARRIER_CONFLICT` | 409 | Un transporteur existe déjà avec ce code. |
| `LOGISTICS_CARRIER_INVALID` | 422 | Le contrat transporteur est invalide. |
| `LOGISTICS_CARRIER_DISABLED` | 409 | Ce transporteur est désactivé. |
| `LOGISTICS_CARRIER_PROVIDER_MISSING` | 500 | Aucun fournisseur transporteur n'est disponible. |
| `LOGISTICS_CARRIER_UNAVAILABLE` | 503 | Le transporteur est temporairement indisponible. |
| `LOGISTICS_CARRIER_SERVICE_UNAVAILABLE` | 422 | Ce service transporteur ne couvre pas le colis demandé. |
| `LOGISTICS_LABEL_FAILED` | 502 | La génération d'étiquette a échoué. |
| `LOGISTICS_TRACKING_EVENT_INVALID` | 422 | L'événement de suivi est invalide. |
| `LOGISTICS_TRACKING_UNKNOWN_SHIPMENT` | 404 | Aucune expédition ne correspond à ce suivi. |
| `LOGISTICS_TRACKING_OUT_OF_SEQUENCE` | 409 | L'événement de suivi est incohérent ou hors séquence. |
| `LOGISTICS_TRACKING_NOT_FOUND` | 404 | Événement de suivi introuvable. |
| `LOGISTICS_ROUTE_NOT_FOUND` | 404 | Tournée introuvable. |
| `LOGISTICS_ROUTE_INVALID` | 422 | La tournée est invalide. |
| `LOGISTICS_ROUTE_STATE` | 409 | L'état de la tournée ne permet pas cette opération. |
| `LOGISTICS_ROUTE_CAPACITY` | 422 | La tournée dépasse la capacité ou les contraintes déclarées. |
| `LOGISTICS_STOP_NOT_FOUND` | 404 | Arrêt de tournée introuvable. |
| `LOGISTICS_STOP_STATE` | 409 | L'état de l'arrêt ne permet pas cette opération. |
| `LOGISTICS_STOP_REORDER_INVALID` | 422 | Le nouvel ordre des arrêts est invalide. |
| `LOGISTICS_WAREHOUSE_NOT_FOUND` | 404 | Entrepôt introuvable. |
| `LOGISTICS_WAREHOUSE_LOCATION_NOT_FOUND` | 404 | Emplacement d'entrepôt introuvable. |
| `LOGISTICS_WAREHOUSE_LOCATION_CONFLICT` | 409 | Un emplacement existe déjà avec ce code. |
| `LOGISTICS_WAREHOUSE_INVALID` | 422 | L'entrepôt est invalide. |
| `LOGISTICS_WAREHOUSE_INSUFFICIENT_STOCK` | 409 | Le stock disponible est insuffisant. |
| `LOGISTICS_MOVEMENT_INVALID` | 422 | Le mouvement d'entrepôt est invalide. |
| `LOGISTICS_MOVEMENT_NOT_FOUND` | 404 | Mouvement d'entrepôt introuvable. |
| `LOGISTICS_POD_NOT_FOUND` | 404 | Preuve de livraison introuvable. |
| `LOGISTICS_POD_INVALID` | 422 | La preuve de livraison est invalide. |
| `LOGISTICS_POD_SHIPMENT_NOT_DELIVERED` | 409 | La preuve de livraison exige une expédition ou un arrêt livré. |
| `LOGISTICS_POD_DISPUTE_INVALID` | 422 | La contestation de la preuve de livraison est invalide. |
| `LOGISTICS_POD_TAMPERED` | 409 | L'intégrité de la preuve de livraison est compromise. |
| `LOGISTICS_ETA_NOT_FOUND` | 404 | Estimation d'arrivée introuvable. |
| `LOGISTICS_ETA_INVALID` | 422 | Les paramètres d'estimation d'arrivée sont invalides. |
| `LOGISTICS_ETA_UNAVAILABLE` | 409 | L'estimation d'arrivée ne peut pas être calculée pour cette expédition. |
| `LOGISTICS_CONFIRMATION_REQUIRED` | 422 | Confirmation explicite requise pour cette opération destructive. |
| `LOGISTICS_JOB_UNKNOWN` | 404 | Tâche planifiée inconnue. |
| `LOGISTICS_RATE_LIMITED` | 429 | Trop de requêtes. |
| `LOGISTICS_NOT_IMPLEMENTED` | 501 | Cette opération n'est pas encore implémentée. |

## Remediation notes

- `LOGISTICS_CONFIG_INVALID` / `CAPABILITY_*` / `SECRET_MISSING`: run
  `raiton kit-logistics doctor --json`, fix the field or define the env secret, then restart.
- `LOGISTICS_ADAPTER_INCOMPLETE`: details list every missing `collection.method`; regenerate the ORM
  adapter with `raiton kit-logistics generate`.
- `LOGISTICS_CARRIER_DISABLED`: inspect `details.trace` and the deny audit entry; re-register or
  select an active carrier.
- `LOGISTICS_TRACKING_OUT_OF_SEQUENCE`: check `details.sequence`, `details.maxSequence` and
  `details.reason` (`sequence` or `invalid_transition`); the timeline is left unchanged.
- `LOGISTICS_WAREHOUSE_INSUFFICIENT_STOCK`: details expose `sku`, `requested`, `available` and
  `locationId`; replenish or reduce quantity.
- `LOGISTICS_QUOTA_EXCEEDED`: details expose `dimension` and `limit`; raise the config quota or
  archive data.
