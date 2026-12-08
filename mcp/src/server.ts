import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BackendClient } from './backend/client.js';
import { registerCatalogTools } from './tools/catalog.js';
import { registerFavoriteTools } from './tools/favorites.js';
import { registerFuelTools } from './tools/fuel.js';
import { registerKeywordTools } from './tools/keywords.js';
import { registerProductTrackingTools } from './tools/product-tracking.js';

export const SERVER_NAME = 'price-tracker';
export const SERVER_VERSION = '1.0.0';

/**
 * Instructions livrées au modèle au moment de l'initialisation MCP.
 *
 * C'est l'équivalent d'un README pour l'agent : le contexte qu'il ne peut pas
 * déduire de la seule signature des outils — d'où viennent les données, à
 * quelle fréquence elles bougent, ce que « bonne affaire » veut dire ici.
 */
const INSTRUCTIONS = `Deux domaines : suivi de prix de produits e-commerce (Amazon), et prix des
carburants en France.

## Produits

Un scrapper relève chaque jour les produits correspondant aux mots-clés suivis,
puis un pipeline reconstruit l'historique de prix et calcule un score d'affaire.

Les mots-clés, favoris et URLs suivies sont personnels : tous les outils lisent
et modifient ceux d'un seul compte utilisateur, fixé par la configuration du
serveur. Retirer un mot-clé ne le retire pas aux autres utilisateurs.

Le score compare le prix du jour au prix habituel *du même produit* sur les
30 derniers jours, relevés aberrants écartés : un score positif signifie
« moins cher que d'habitude ». Il n'y a aucune comparaison entre produits
différents. Un produit dont l'historique récent est encore trop court n'a pas
de score (dealScore null).

« BONNE AFFAIRE » est un verdict déjà appliqué par le serveur, il n'y a pas de
seuil à réinterpréter.

Les données ne changent qu'une fois par jour, après l'exécution du pipeline :
inutile de rappeler les outils en boucle. Commencer par get_dashboard pour
savoir ce qui est suivi, puis search_products pour creuser un mot-clé.

Ajouter un mot-clé ne produit aucun résultat immédiat : le scrape suivant le
prendra en compte.

Deux façons de suivre le prix d'un produit *précis*, en plus des mots-clés :
- track_product_url suit une fiche produit amazon.fr directement, sans passer
  par une recherche par mot-clé.
- add_favorite suit l'évolution de prix d'un produit déjà connu (trouvé via
  search_products, get_product ou list_tracked_urls) et le garde visible dans
  list_favorites ; il garantit aussi la continuité de son suivi. Contrairement
  à track_keyword/track_product_url, add_favorite et remove_favorite sont
  idempotents.

## Carburants

Prix officiels des stations-service (flux « Prix des carburants » de
data.economie.gouv.fr), réimportés toutes les 30 minutes. Chaque prix porte la
date à laquelle la station l'a déclaré : un prix ANCIEN n'est pas faux, il peut
simplement ne pas avoir changé. Les enseignes viennent d'OpenStreetMap (ODbL) :
citer « © contributeurs OpenStreetMap » si tu les reprends dans une réponse.

find_fuel_stations cherche autour de coordonnées GPS — il n'y a pas de
géocodage, fournis toi-même latitude et longitude. Les identifiants de station
sont les identifiants officiels (des chiffres).

Avec fuel=electricite, find_fuel_stations renvoie les stations de recharge de
la base nationale IRVE (data.gouv.fr, Licence Ouverte, importée chaque jour) au
lieu des stations-service : points de charge identiques regroupés, puissance,
prises et prix TTC au kWh hors abonnement — déclaré par l'opérateur
(QualiCharge), ou lu dans le tarif qu'il publie et alors à vérifier, ou non
communiqué. minPowerKw filtre la puissance (50 = charge rapide). Les frais de
temps ou de stationnement s'ajoutent au prix au kWh. Certains tarifs changent
selon l'heure : le prix donné est celui de l'heure de la recherche, avec la
fourchette de la semaine — pour une recharge plus tard, le dire à l'utilisateur.
Les frais de congestion ne s'appliquent que si la station est saturée, ce
qu'aucune source ne publie en direct. Une borne ne peut pas être
mise en favori : les favoris et leurs alertes ne concernent que les carburants.

Les stations favorites sont personnelles. list_favorite_stations donne, pour
chaque carburant, une prévision à 24 h issue de modèles entraînés sur
l'historique officiel : risque qu'une rupture commence (carburant disponible)
ou chance qu'il revienne à la pompe (carburant en rupture). Ce sont des
probabilités, pas des dates : « avant <heure> » est la fin de l'horizon, pas
l'heure prévue de l'événement. Toutes les heures affichées sont celles de Paris.

Mettre une station en favori l'ajoute aux alertes carburant de l'utilisateur
(SMS / messagerie, si son profil a un numéro et des carburants surveillés) :
ne le fais que s'il le demande.`;

/**
 * Fabrique un serveur MCP neuf.
 *
 * Le transport HTTP est utilisé en mode *stateless* : une instance par requête,
 * ce qui évite que deux clients se marchent dessus sur les identifiants de
 * requête JSON-RPC. D'où une fabrique plutôt qu'un singleton.
 */
export function createMcpServer(backend: BackendClient): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );

  registerCatalogTools(server, backend);
  registerKeywordTools(server, backend);
  registerProductTrackingTools(server, backend);
  registerFavoriteTools(server, backend);
  registerFuelTools(server, backend);

  return server;
}
