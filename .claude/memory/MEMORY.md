# Mémoire consolidée des sessions passées

Ce que les sessions Claude Code passées ont appris et que `CLAUDE.md` ne dit pas. **Le code fait
foi** : une ligne qu'il contredit est périmée, corrige-la. Dernière consolidation **2026-12-08**
(35 sessions, 2026-08-08 → 2026-12-04). **Dépôt public** : ni donnée personnelle, ni secret, ni
hôte, ni détail du serveur réel ; seulement la connaissance du code. ≤ ~180 lignes (~4 k tokens,
importé dans chaque session).

## Leçons et pièges

### Environnement cloud et outillage
- Proxy : **coupés** amazon.fr (202 vide ou page anti-robot, ne pas contourner),
  data.economie.gouv.fr, data.gouv.fr (export OSM), openfoodfacts, tuiles OSM (carte grise :
  normal). **Joignable** : `donnees.roulez-eco.fr`, miroir XML des déclarations carburant
  (`opendata/annee/<y>`, `jour/<AAAAMMJJ>`, `instantane`) ; `proxy.transport.data.gouv.fr` (base IRVE
  consolidée, flux dynamique IRVE, registre QualiCharge : `resource/qualicharge-irve-ocpi-tarifs`, cible
  de la redirection data.gouv.fr). Ce qui n'a pas tourné contre la vraie source (crawl, API, `$geoNear`)
  se dit non vérifié. Un sous-agent `web-fetch` lit parfois ce que le proxy coupe (il a trouvé la
  redirection).
- Pas de Docker ni de `mongod`. Vrai Mongo 7 : `mongodb-memory-server` de `e2e/` (`npm ci` dans
  `e2e/`, `createRequire('<repo>/e2e/package.json')`). mongomock cale au-delà de ~100 k docs.
- `pkill -f "<motif>"` tue le shell qui le lance (exit 144, la suite ne tourne pas) : tuer par PID,
  dans un appel séparé (`ps -eo pid,args` ; `ss` absent). Un vieux serveur sur le port a faussé
  plusieurs vérifs (`EADDRINUSE`, « no matching decryption secret ») : lire le log de démarrage.
- Aucun formateur configuré : ne jamais reformater un fichier entier. `npm run lint` du frontend
  est interactif et inutile. Vérifier = typecheck + tests + `next build`. `backend/` n'a pas de
  script `typecheck` : `npx tsc --noEmit -p tsconfig.json`. Vitest ne vérifie pas les types.
- Playwright : `executablePath: '/opt/pw-browsers/chromium'`. Script hors projet : pas de
  `"type": "module"` hérité, `NODE_PATH` ignoré en ESM (`createRequire`), top-level await → `.mts`.
  Script hors de `pipeline/` important `src.*` : `PYTHONPATH=.`. Mémoire : `ru_maxrss`.
- Réécrire un fichier perd les invisibles (U+00A0, U+202F, U+2007 de `QuantityParser.normalize`,
  U+200E/F des fixtures) : éditer en place, écrire `\u…`. Avant un remplacement dans `CLAUDE.md`,
  `grep -n` le texte exact (lignes recoupées).
- `.gitignore` : `.claude/` interdit toute ré-inclusion → `.claude/*` + un `!.claude/<dir>/` par
  dossier.
- Refusés par le mode auto : code externe (`npx skills add` → lire le `SKILL.md` brut, copier
  relu), rafales offensives (auditer sur le code), push forcé, `git push --delete` (403 : seul le
  propriétaire supprime une branche distante, le dire tout de suite).
- Hook : non testable dans la session qui le crée →
  `CLAUDE_CODE_REMOTE=true CLAUDE_PROJECT_DIR=$PWD .claude/hooks/session-start.sh`. Tester l'échec.
- Vérifier en production : l'utilisateur ouvre une session sur sa machine ; `send_message` vers elle
  demande sa confirmation (`confirm_repository_trust`), et sa réponse peut ne pas revenir → la lire
  avec `list_events`. Lui demander de la lecture seule, sans secret recopié.
- CI : push GHCR parfois `denied: write_package` avec tests verts → relancer les jobs en échec.
  Avant d'interpréter un résultat produit par une image, prouver laquelle a tourné.

### Méthodes de vérification qui ont payé
- **Contrat sans Docker** : Mongo en mémoire → `node backend/dist/main.js` (`MONGODB_URI`,
  `BACKEND_AUTH_SECRET`) → `npm run gen:api` dans `frontend/` **et** `mcp/`. Régénérer avant de
  modifier doit donner un diff vide ; le diff final, les seuls ajouts attendus. L'URI : `grep
  '^mongodb://'` (le 1er lancement écrit d'abord le téléchargement de `mongod`).
- **Vraie page malgré Google** : `e2e/lib/forge.mjs` (`sessionCookie`) + `AUTH_TRUST_HOST=true` +
  `next start`/`next dev` avec `BACKEND_URL` vers un faux backend ou le vrai. Capture Playwright
  relue : a trouvé un défaut invisible aux tests à chaque session UI. Ne pas renoncer « faute de
  login ». Mise en page : 360 et 390 px, `scrollWidth` vs largeur (ignorer les tuiles Leaflet).
- **Mutation** : remettre l'ancien code (`git stash`), voir le test échouer. Obligatoire pour les
  règles de refus, de sécurité, de réessai et de fuite d'avenir.
- **Refacto** : vert avant et après, caractérisation validée sur l'ancien code, un commit `fix`
  par changement de comportement. Sinon comparer ancien et nouveau hors suite (importlib :
  `sys.modules[name] = mod` avant `exec_module`, sinon `@dataclass` casse).
- **Angles morts des tests**, à nommer dans le compte rendu : points d'entrée `python -m` (un import
  fantôme est resté vert ; les importer sans env, ou `runpy.run_module(..., run_name="__main__")`
  avec mongomock et fetchs bouchonnés) ; agrégations du backend (specs à `aggregate()` mocké, seul
  l'e2e les exécute) ; contraintes des Server Actions (seul `next build`) ; mise en page ; vrai crawl.
- Chiffres incohérents entre eux (marque = EAN, MPN à 0 %) = lecture en panne ou page en anglais,
  pas un fait métier. Se fier au code plutôt qu'à la doc ; élargir un grep avant d'affirmer une
  absence ; après un renommage, chercher l'ancien nom dans commentaires, README, `CLAUDE.md`,
  skills. Une même règle a été trouvée en 3 copies : chercher son propriétaire avant d'ajouter.

### Backend, MCP, e2e
- `POST /api/v1/keywords` → 201 **sans corps** : lire `text()`, parser si non vide. Faux `fetch`
  en 204 : corps `null`.
- `noUnusedLocals` : `const { x, ...rest }` casse le build (scinder la conversion). `_id` URL →
  typer `_id: string` (driver v6). `indexExists()` lève `NamespaceNotFound` sur une collection
  absente (bloquait le démarrage sur base neuve).
- Ne pas « nettoyer » les `overrides` (justifiés dans `//overrides`, cassent seulement au
  `npm ci --omit=dev` du Dockerfile). Jeton interne sur `node:crypto` : `jose` est ESM-only et
  casse Jest CJS.
- `AUTH_ALLOWED_EMAILS` n'est lue que par le frontend : elle ne coupe pas le MCP. `scrapedAt`
  vaut `''` (pas `null`) sans relevé.
- e2e : sondes de traversée en HTTP brut (`rawGet`, `fetch` normalise `..`) ; `callServerAction`
  n'envoie que du JSON ; chercher un numéro sous forme E.164 (le placeholder donne un faux positif).

### Frontend
- `restoreMocks: true` → mocks par défaut dans `beforeEach`. `FavoriteButton` ne lit
  `initialFavorite` qu'au montage : tester par interaction.
- Un retrait en 404 est avalé (`ignoreNotFound`) : ce qu'une liste affiche doit être retirable par
  la même source, sinon la ligne revient.
- Route supprimée → `.next/types` périmé (TS2307) : le supprimer. Rebuild après un build cassé.
- Dates : `toLocaleDateString` sans `timeZone`, ou ISO découpée à la main → la veille sur serveur
  UTC. Motif de revue. `hour: 'numeric'` en fr-FR rend « 00 » à minuit.
- Grille sans gabarit + `truncate` → colonne qui s'élargit (747 px sur 360) : `grid-cols-1` ou
  `min-w-0`.
- Leaflet : popup ouverte pendant `flyTo` → carte figée (`map.once('moveend')`). `leaflet.css` passe
  après `globals.css` : préfixer par `.leaflet-container`. Pas de couleur `success` (`--color-deal*`).

### Pipeline, carburants, ML
- `build_price_history` réagrège tout `items_raw` : supprimer en aval ne tient pas. Il écrit en
  `$set` + upsert pour préserver `unavailable` : ne pas passer en remplacement.
- mongomock ignore l'étage `$unset` (`$project` d'exclusion). EAN de test : clé de contrôle valide.
- **Ne jamais renommer ni déplacer `ShortageModel` ni `_logit`** : le pickle en service les
  référence par chemin de module.
- Tout **nouveau DAG naît en pause** (rien dans le dépôt ne change ce défaut). Fonction dépendante
  d'un modèle invisible avant entraînement ; collection vidée « sans modèle » ≈ panne : vérifier le
  DAG avant de chercher un bug.
- `DagBag` : Python 3.12, `AIRFLOW__CORE__DAGS_FOLDER=<repo>/airflow/dags`, charger avec
  `PIPELINE_EXECUTOR=docker` puis `kubernetes`.
- Archive : `type` de rupture vide en 2024 → temporaire ; fin < début → non close ; heure ambiguë →
  été, inexistante → avancée. Croiser `instantane` et `jour` a mesuré les ruptures perdues.
- `bz2` tronqué lève `ValueError` (attrapée) ; seule `csv.Error` échappe à `_fetch_brands`.
- Entraînement réel ~91 s, pic 2,5 à 2,8 Go ; aucune `resources` sur les Pods de tâche.
- « Pas de mouvement du jour » se teste via `_same_day_move`, pas `trendDirection`.

### Scrapper et Amazon
- Tester un handler : HTML local dans un vrai Chromium, servi en `text/html; charset=utf-8` (sinon
  « € » corrompu → faux `unitPrice: null`), avant/après par `git stash`. Mesures réelles hors cloud.
- Libellés : « Nombre d’ articles » (espace) ; « Nombre d'unités »/« Unit count » = contenance ;
  « Model name » = gamme ; « Manufacturer contact information » ≠ marque. `parseUnitPrice` : format
  français seulement. « Aucun résultat pour » : chercher dans tout le texte (nav en tête).
- `reparseQuantities` ne rattrape pas un libellé raté (ligne brute non stockée).
- Un doc `items_raw` par (url, day) : passages superposés (découper par `scrapedAt`). Les relances
  manuelles dans la journée ont été suivies d'un crawl nocturne réduit, répercuté par la fraîcheur.
- **Mono-boutique implicite**, en échec silencieux dès une 2ᵉ enseigne : `find({ keyword })` sans
  `shop`, URLs suivies toutes envoyées à Amazon, `ProductUrl` limité à amazon.fr, dernier jour de
  scrape tous magasins confondus (une enseigne bloquée serait masquée puis purgée), pannes non
  isolées dans `ScrapeProductsUseCase`, deux crawls > 3 h. À traiter avant un nouveau crawler.
- Un test qui réutilise la constante testée (`IDENTITY_FIELDS`) est tautologique : lister en dur.

### Défauts repérés, non corrigés (vérifiés le 2026-12-08)
- « Moyenne glissante 30 jours » périmé depuis Hampel : `product.response.ts:69` (+ `gen:api`),
  `deal-policy.ts`, `product/[id]/page.tsx`. Commentaire faux « Un seul appel HTTP »
  (`fuel_prices_dag.py:34`).
- `FavoriteStationCard` : carburant en rupture sans `restockOutlook` → rien d'affiché.
- `CROSSED_OUT_PRICE_SELECTOR` non borné aux blocs de l'article (piège du prix d'un remplaçant ?).
- `airflow-scheduler.yaml` : `HOSTNAME_CALLABLE` par IP de Pod, cause probable de logs introuvables
  après recréation du scheduler (correctif hostname + Service headless non fusionné).
- Pas de script versionné pour `gen:api` sans backend.
- Bornes : noms d'enseigne IRVE inconnus gardés tels quels (« McDonald's - Clichy Sous Bois »,
  « ZAC de … ») dans le sélecteur de réseau ; prix du texte libre faux sur un tarif heures pleines
  sans unité (« 6ct from 6am | 3ct/kwh » → 0,03 €). Repérés le 2026-12-08 sur la base réelle.

## Décisions et pourquoi
- **Monolithe modulaire** : Mongo partagée, chaque collection appartient à son écrivain, écritures
  batch hors HTTP. DTO = forme seule, la règle vit dans l'objet-valeur (deux copies divergent).
  Liveness = processus seul (pas de redémarrage en boucle sur panne Mongo), readiness pingue Mongo.
- **Hampel en log avec plancher** plutôt que médiane (saccadée à 5 relevés), moyenne tronquée
  (retire 0 ou 1 point), Tukey ou MAD sans plancher (IQR = 0 sur des prix en paliers).
- **Prédire du relatif, jamais un niveau** : le modèle retiré en #7 prédisait 17,82 € pour 3,45 €.
  Piste non tranchée : « baisse ≥ 5 % sous 7 j » calibrée (`ModelSpec`, backtest, garde naïve),
  après un rapport de prédictibilité en lecture seule. Prix en paliers, collecte depuis mi-2026
  (pas de saisonnalité), horizons en jours de calendrier.
- **Pas de prix externes dans `items_raw`** : `findLastScrapeDay` masquerait le catalogue et
  refine/score/purge devraient filtrer. Une collection dédiée, alimentée par le pipeline. Open
  Prices est trop épars pour `MIN_OBSERVATIONS`.
- **Rapprochement inter-enseignes** : EAN = preuve, autres champs = veto, précision avant rappel ;
  étape après `refine`, `priceGapPct` distinct du score (`docs/etude-magasin-concurrent.md`).
- « Temporairement en rupture de stock » ≠ indisponible (achetable, vrai prix).
- **Alerte poussée par le pipeline**, pas tirée par un agent : seul le pipeline voit l'avant et
  l'après, ce qui est déterministe et testable sous mongomock.
- **Import carburant en une tâche** : pull `Always` (192 Pods par jour au lieu de 48), flux trop
  lourd pour XCom. Prix : un run vert peut cacher une panne OSM. Budget : timeout + retries ×
  délai < 30 min, et tout ajout dans `import_job` le consomme.
- **Archive et flux** : le flux n'a ni historique ni ruptures < 30 min ; l'archive est nocturne.
  Parts dépt./France sur les couples vendus à `t` (`alive_count`) ; part sans dénominateur = NaN.
- OSM : `brand` vide + `name` d'enseigne connue → `name`. Enseigne choisie absente → « (0) ».
  Maps : recherche texte (Places est payant), lien frère du bouton (`<a>` dans `<button>` invalide).
- MCP : `stationId` validé par zod contre `../` ; refus métier laissés au backend (lisibles par
  l'agent) ; garde-fou SMS dans les instructions, pas dans l'annotation.
- **Auth** : Keycloak écarté (Java + Postgres, ~1 Go, pages exposées) → HS256 interne, un secret
  par émetteur. **PWA** plutôt que native : secret backend non embarquable, OAuth Google refusé en
  WebView. Toute auth devant manifeste et icônes casse l'installation ; Basic et Bearer s'excluent.
- **Sécurité** : CSRF des actions = `Origin` égal à `X-Forwarded-Host` (un proxy devant doit garder
  le Host, sinon `allowedOrigins`) ; saisie → `escapeRegex` avant `$regex` ; toute nouvelle route
  exposée prévoit limitation de débit et en-têtes de sécurité.
- **Harness** : dépendances dans le hook SessionStart versionné (suivent le code), setup script =
  outils système. Skill clean-code écrit pour le dépôt (skills.sh contredit ses exceptions).

## Procédure de reprise (dreaming incrémental)
1. `list_sessions` (mine) : sessions closes de ce dépôt depuis la dernière consolidation, hors
   autres projets et sessions purement serveur/déploiement.
2. Lecture par lots (sous-agents, `list_events` `kinds: ["user","assistant"]`, remonter avec
   `before_id`) : leçons et décisions seulement, vérifiées dans le code, absentes de `CLAUDE.md`.
3. Fusionner : retirer ce que le code a rendu faux, promouvoir en `CLAUDE.md` ce qui devient
   convention, rayer les défauts corrigés, mettre la date à jour, rester ≤ ~180 lignes.
