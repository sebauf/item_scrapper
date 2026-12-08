# Backend — API price tracker

Service NestJS (moteur HTTP Fastify) : **seul composant applicatif autorisé à
lire MongoDB pour l'affichage**. Le frontend l'appelle en HTTP côté serveur et
n'embarque plus de driver Mongo.

## Démarrage

```bash
cd backend
npm install
cp .env.example .env        # ajuster MONGODB_URI si besoin
npm run start:dev           # http://localhost:3001, docs sur /docs
```

| Script | Effet |
|---|---|
| `npm run start:dev` | serveur en watch |
| `npm run build` | compile vers `dist/` |
| `npm run start:prod` | exécute `dist/main.js` |
| `npm test` | tests unitaires (Jest) |

## Organisation

```
src/
├── config/            AppConfig — variables d'env validées au démarrage
├── shared/
│   ├── domain/        DomainError et ses 3 familles (400 / 409 / 404), UserId et
│   │                  ProductId — objets-valeurs utilisés par plusieurs modules
│   ├── infrastructure/mongo/   connexion partagée + index requis
│   └── interface/http/         traduction erreur métier → réponse HTTP
├── health/            sondes /health/live et /health/ready
└── modules/
    ├── keyword/       contexte « mots-clés suivis » — écriture + lecture
    │   ├── domain/            Keyword (agrégat), KeywordName (objet-valeur),
    │   │                      KeywordRepository (port), erreurs métier
    │   ├── application/
    │   │   ├── commands/      écriture — modifient l'état, ne renvoient rien
    │   │   ├── queries/       lecture — renvoient des données d'affichage
    │   │   └── ports/         contrats attendus de l'infrastructure
    │   ├── infrastructure/    implémentations MongoDB des ports
    │   ├── interface/         controller + DTO d'entrée/sortie
    │   └── testing/           doubles de test (exclus du build)
    ├── fuel/          contexte « carburants » — lit fuel_stations et charging_stations, écrit favorite_stations
    ├── profile/       profil utilisateur — numéro (E.164) et carburants des alertes, écrit user_profiles
    └── catalog/       contexte « produits et prix » — lecture seule
        ├── domain/            ProductQuery (objet-valeur),
        │                      DealPolicy (le seuil de bonne affaire)
        ├── application/       queries + ports de read model
        ├── infrastructure/    agrégations Mongo + mapper document → DTO
        └── interface/         controllers + DTO de réponse
```

### Règle de dépendance

`domain` → rien · `application` → `domain` · `infrastructure` et `interface` → tout.

Concrètement : aucun fichier de `domain/` n'importe `@nestjs/*` ni `mongodb`. On
peut tester tout le métier sans lancer ni serveur ni base.

### CQRS-lite

Deux chemins distincts, une seule base :

- **Écriture** (`commands/`) — passe par l'agrégat `Keyword`, qui refuse les
  transitions illégales. C'est là que vivent les règles.
- **Lecture** (`queries/` + `ports/*.read-model.ts`) — requêtes taillées pour un
  écran, renvoyant des structures plates. Pas d'agrégat : ces données sont
  produites par le scrapper et le pipeline, le backend ne les modifie jamais,
  donc il n'y a aucun invariant à protéger.

## Authentification

Toute route exige `Authorization: Bearer <jeton interne>`, sauf les sondes
(`@Public()`) — sinon **401**. Le backend ne parle jamais à Google : le jeton
est un JWT HS256 de 60 s qui porte l'adresse e-mail vérifiée, identifiant de
l'utilisateur (`shared/domain/user-id.ts`). Chaque émetteur a son secret :

| Émetteur (`iss`) | Secret | Peut agir au nom de |
|---|---|---|
| `price-tracker-frontend` | `BACKEND_AUTH_SECRET` | tout utilisateur (il détient les sessions) |
| `price-tracker-mcp` | `MCP_BACKEND_AUTH_SECRET` (≠ le précédent) | `MCP_USER_EMAIL` seulement |

Un Pod MCP compromis ne donne donc accès qu'au compte du MCP.

**Quotas** par utilisateur : `MAX_KEYWORDS_PER_USER` (10) et
`MAX_TRACKED_URLS_PER_USER` (100, favoris compris), 0 = illimité. Le budget de
crawl est commun à tous les comptes (~155 requêtes par mot-clé au pire, 1 par
URL suivie, sur 1000) : un compte ne doit pas pouvoir affamer les autres.

La garde est globale et posée par `configureApp` : les tests d'API la
traversent (`authAs(user)` dans `src/testing/http.ts`), et une route ajoutée
sans y penser répond 401 plutôt que d'être ouverte.

Pour appeler l'API à la main : `npm run token -- moi@gmail.com` (jeton de
15 min), à coller dans le bouton « Authorize » de `/docs` ou dans curl.

**Données personnelles** : mots-clés et URLs suivies sont des abonnements
(`subscribers[]` sur le document partagé, `enabled` dérivé pour le scrapper) ;
favoris et stations favorites portent un `userId`. Le catalogue (produits,
scores, carburants) reste commun. Au démarrage, les données antérieures aux
comptes sont rattachées à `AUTH_LEGACY_OWNER_EMAIL` si elle est renseignée.

## API

Préfixe `/api/v1` (sauf les sondes, volontairement hors versionnement). Toutes
les routes ci-dessous (sauf `/health/*`) répondent **401** sans jeton valide ;
celles marquées *(perso)* portent sur les données de l'utilisateur du jeton.

| Méthode | Route | Réponses |
|---|---|---|
| `GET` | `/api/v1/dashboard` | 200 — *(perso)* compteurs + meilleures affaires, sur ses mots-clés et URLs suivies |
| `GET` | `/api/v1/keywords` | 200 — *(perso)* mots-clés suivis + nb de produits + dernier scrape |
| `POST` | `/api/v1/keywords` | 201 · 400 nom invalide · 409 déjà suivi *par cet utilisateur* · 409 `KEYWORD_QUOTA_EXCEEDED` |
| `DELETE` | `/api/v1/keywords/{keyword}` | 204 (idempotent, ne retire que son abonnement) · 404 suivi par personne |
| `GET` | `/api/v1/keywords/{keyword}/products` | 200 · 400 filtre invalide |
| `GET` | `/api/v1/products/{id}` | 200 · 400 id mal formé · 404 inconnu |
| `GET` | `/api/v1/fuel-stations` | 200 — stations (ou bornes de recharge avec `fuel=electricite`) autour d'un point · 400 position/rayon/carburant/tri/puissance invalide |
| `GET` | `/api/v1/product-urls` | 200 — *(perso)* URLs suivies à l'unité |
| `POST` | `/api/v1/product-urls` | 201 · 400 URL invalide · 409 déjà suivie par cet utilisateur · 409 `PRODUCT_URL_QUOTA_EXCEEDED` |
| `DELETE` | `/api/v1/product-urls/{id}` | 204 · 400 id mal formé · 404 suivie par personne |
| `GET` | `/api/v1/favorites` | 200 — *(perso)* favoris, fiche complète |
| `GET` | `/api/v1/favorites/{id}` | 200 — *(perso)* `{ isFavorite }` |
| `POST` | `/api/v1/favorites` | 201 (idempotent, suit aussi l'URL) · 400 id mal formé · 409 `PRODUCT_URL_QUOTA_EXCEEDED` |
| `DELETE` | `/api/v1/favorites/{id}` | 204 (idempotent) · 400 id mal formé |
| `GET` | `/api/v1/fuel-stations/favorites` | 200 — *(perso)* stations favorites (`id`, `addedAt`) |
| `PUT` | `/api/v1/fuel-stations/favorites/{id}` | 204 (idempotent) · 400 id mal formé · 404 station absente du flux |
| `DELETE` | `/api/v1/fuel-stations/favorites/{id}` | 204 (idempotent) · 400 id mal formé |
| `GET` | `/api/v1/profile` | 200 — *(perso)* numéro, carburants surveillés, nb de stations favorites, `fuelAlerts { active, missing[] }` |
| `PUT` | `/api/v1/profile` | 200 — *(perso)* remplace `{ phone, alertFuels }`, renvoie le profil (numéro normalisé E.164) · 400 `INVALID_PHONE_NUMBER` / `INVALID_ALERT_FUELS` |
| `GET` | `/health/live` | 200 — le processus répond |
| `GET` | `/health/ready` | 200 · 503 si MongoDB est injoignable |

Paramètres de `/keywords/{keyword}/products` : `q` (titre), `deals` (1/0),
`min`, `max` (prix), `sort` (`deals` · `price_asc` · `price_desc` · `discount`),
`page` (24 produits par page). Un mot-clé inconnu renvoie 200 avec des
compteurs à zéro — c'est au client de décider s'il affiche une 404.

Paramètres de `/fuel-stations` : `lat`, `lng` (obligatoires), `radiusKm` (≤ 30,
défaut 10), `fuel` (`gazole` · `e10` · `sp98` · `sp95` · `e85` · `gplc`), `sort`
(`distance` par défaut, `price` exige `fuel`). Au plus 200 stations, `truncated`
signale la coupure. Chaque station porte `brand` et `name` (enseigne et nom
d'après OpenStreetMap, `null` si la station n'y est pas rapprochée) et
`isFavorite`. Chaque prix porte `isStale` : déclaré par la station il y a
plus de 72 h (`fuel/domain/freshness-policy.ts`). Un prix ancien est **signalé,
pas masqué** — l'inverse de la règle ci-dessous, et volontairement : ici c'est la
station qui déclare, un prix inchangé depuis quatre jours peut être exact.

**Électricité** : `fuel=electricite` lit `charging_stations` (base IRVE, un
document par point de charge) et remplit `chargingStations` au lieu de
`stations` (vide). Les points d'une station identiques en puissance, prises et
tarif sont regroupés en `offers` (`count`), et le plafond de 200 compte des
**stations** (un parking parisien a jusqu'à 505 points). `minPowerKw` (> 0,
≤ 1000, électricité seulement, sinon 400) garde les points assez puissants — une
puissance inconnue ne passe pas le filtre. `sort=price` trie sur
`minPricePerKwh` (offre la moins chère), stations sans prix en dernier, puis
par distance. `brands[]` compte des stations par réseau, puissance appliquée.
« Tous » (`fuel` absent) ne comprend pas l'électricité.

### Fraîcheur : seul le dernier passage du scrapper est affiché

Les listes et les compteurs ne montrent que les produits relevés lors du
**dernier passage** du scrapper (`shared/infrastructure/mongo/last-scrape.ts`).
Un produit sans relevé ce jour-là est un produit que le scrapper n'a pas pu
revoir — page morte, redirection, blocage — et son dernier prix connu n'est plus
un prix affichable.

Deux conséquences à connaître avant de toucher à l'un des deux réglages :

- le filtre suppose que le budget de crawl couvre tout le catalogue à chaque
  exécution (`MAX_REQUESTS_PER_CRAWL`, 1000) ; avec un budget plus court, les
  relectures tournent d'un jour sur l'autre et des fiches bien vivantes
  disparaîtraient de l'écran ;
- `GET /api/v1/products/:id` en est **exempt** : une fiche reste accessible par
  lien direct, sinon un favori retiré de la vente disparaîtrait sans un mot de
  l'écran de suivi.

Pendant qu'un scrape tourne, l'affichage se remplit au fil du passage : seuls
les produits déjà relus du jour sont visibles.

### Deux différences volontaires avec l'ancien code du frontend

**`null` plutôt qu'absent.** `dealScore`, `predictedPrice` et `trendDirection`
valaient `undefined` et disparaissaient du JSON ; ils valent maintenant `null`.
Un test `!== undefined` côté frontend doit donc devenir `!= null`.

**`isDeal` est calculé côté serveur.** Le frontend recevait le score brut et
appliquait lui-même le seuil. Il reçoit désormais le booléen : la politique
« bonne affaire » n'a plus qu'un seul propriétaire (`catalog/domain/deal-policy.ts`).

De même, chaque produit porte un champ `id` déjà encodé : le frontend n'a plus à
encoder d'URL pour construire ses liens.

Contrat OpenAPI : `/openapi.json` (UI sur `/docs`). C'est la source depuis
laquelle le frontend générera ses types.

## Propriété des collections MongoDB

La base est partagée entre les services ; l'écriture ne l'est pas.

| Collection | Écrite par | Lue par le backend |
|---|---|---|
| `keywords` | **backend** — `subscribers[]` + `enabled` dérivé (et seed du scrapper, cf. dette ci-dessous) | oui |
| `tracked_urls` | **backend** — même modèle que `keywords` ; lue par le scrapper et la purge | oui |
| `favorites` | **backend** — `{ userId, url }` ; `url` lue par la purge | oui |
| `items_raw` | scrapper | oui |
| `price_history`, `deal_scores` | pipeline | oui |
| `fuel_stations` | pipeline (import du flux carburants) | oui |
| `charging_stations` | pipeline (import quotidien de la base IRVE + tarifs QualiCharge) | oui |
| `favorite_stations` | **backend** (étoile de la carte carburants) — `{ userId, stationId }`, relue (stations de chaque utilisateur) par l'alerte de réapprovisionnement du pipeline | oui |
| `user_profiles` | **backend** (page Profil) — `{ _id: userId, phone, alertFuels }` ; relue par l'alerte de réapprovisionnement (destinataire + carburants) | oui |

**Dette assumée** : le scrapper lit encore `keywords` directement au lieu de
passer par `GET /api/v1/keywords`, et y seede ses mots-clés par défaut. La
bascule est repoussée ; son port `IKeywordRepository` existe déjà côté scrapper,
il n'y aura qu'une implémentation HTTP à y brancher.
