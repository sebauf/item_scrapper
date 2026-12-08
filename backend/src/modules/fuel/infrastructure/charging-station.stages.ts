import { Document } from 'mongodb';
import { MAX_STATIONS, StationSearch } from '../domain/station-search';
import { tariffHourSlot } from '../domain/tariff-hour';
import { geoNear } from './fuel-station.stages';

/**
 * Pipelines d'agrégation d'une recherche de bornes de recharge.
 *
 * `charging_stations` tient **un document par point de charge** (c'est la
 * granularité de la base IRVE). La réponse, elle, est par **station** : un
 * parking parisien compte jusqu'à 505 points, et un plafond compté en points
 * n'aurait montré que 2 stations dans un rayon de 2 km autour de Paris (base
 * du 08/12/2026). D'où, après le `$geoNear` :
 *
 * 1. un `$group` par station **et** par offre (puissance, prises, tarif) qui
 *    compte les points identiques ;
 * 2. un `$group` par station qui rassemble ses offres, de la plus puissante à
 *    la moins puissante, avec la plus faible distance, la plus forte puissance
 *    et le plus bas prix connu ;
 * 3. le tri, puis le plafond `MAX_STATIONS` (+ 1 pour détecter la coupure),
 *    compté en stations.
 *
 * Avant le regroupement, chaque point prend le prix et les frais de **l'heure
 * de la recherche** : un tarif qui change selon l'heure porte une grille
 * (`tariffHours`, 168 cases, heure de Paris → indice dans `tariffPeriods`),
 * cf. pipeline/src/fuel/charging/ocpi.py. Sans grille, ou case sans prix au
 * kWh, on garde `pricePerKwh` / `fees` du document, valables à toute heure
 * (pire cas de la semaine). Le tri par prix et la couleur de la carte suivent
 * donc le prix de l'heure.
 *
 * La puissance minimale et le réseau entrent dans le `query` du `$geoNear` :
 * une station ne garde que ses points assez puissants, et disparaît si elle
 * n'en a aucun. Un point de puissance inconnue (`null`) ne passe pas un filtre
 * de puissance : qui demande ≥ 50 kW ne veut pas d'une borne qui tait la sienne.
 */
export function nearChargingStationsPipeline(search: StationSearch, priceAt: Date): Document[] {
  const query = powerQuery(search);
  if (search.brand !== null) query.brand = search.brand;

  return [
    geoNear(search, query),
    currentTariffStage(tariffHourSlot(priceAt)),
    {
      $group: {
        _id: {
          // Une station sans identifiant (aucune le 08/12/2026) reste seule.
          station: { $ifNull: ['$stationId', '$_id'] },
          powerKw: { $ifNull: ['$powerKw', null] },
          connectors: { $ifNull: ['$connectors', []] },
          free: { $ifNull: ['$free', false] },
          pricePerKwh: { $ifNull: ['$currentTariff.pricePerKwh', '$pricePerKwh', null] },
          priceSource: { $ifNull: ['$priceSource', null] },
          pricePerKwhRange: { $ifNull: ['$pricePerKwhRange', null] },
          fees: { $ifNull: ['$currentTariff.fees', '$fees', []] },
          feesVaryByHour: { $ifNull: ['$feesVaryByHour', false] },
          tariffText: { $ifNull: ['$tariffText', null] },
          tariffUrl: { $ifNull: ['$tariffUrl', null] },
        },
        count: { $sum: 1 },
        distanceMeters: { $min: '$distanceMeters' },
        location: { $first: '$location' },
        name: { $first: '$stationName' },
        brand: { $first: '$brand' },
        operator: { $first: '$operator' },
        address: { $first: '$address' },
        updatedAt: { $max: '$updatedAt' },
      },
    },
    // Ordre des offres dans leur station (`$push` suit l'ordre d'entrée).
    { $sort: { '_id.powerKw': -1, '_id.pricePerKwh': 1, count: -1 } },
    {
      $group: {
        _id: '$_id.station',
        offers: {
          $push: {
            count: '$count',
            powerKw: '$_id.powerKw',
            connectors: '$_id.connectors',
            free: '$_id.free',
            pricePerKwh: '$_id.pricePerKwh',
            priceSource: '$_id.priceSource',
            pricePerKwhRange: '$_id.pricePerKwhRange',
            fees: '$_id.fees',
            feesVaryByHour: '$_id.feesVaryByHour',
            tariffText: '$_id.tariffText',
            tariffUrl: '$_id.tariffUrl',
          },
        },
        pointCount: { $sum: '$count' },
        distanceMeters: { $min: '$distanceMeters' },
        maxPowerKw: { $max: '$_id.powerKw' },
        // `$min` ignore les null : null seulement si aucun prix n'est connu.
        minPricePerKwh: { $min: '$_id.pricePerKwh' },
        location: { $first: '$location' },
        name: { $first: '$name' },
        brand: { $first: '$brand' },
        operator: { $first: '$operator' },
        address: { $first: '$address' },
        updatedAt: { $max: '$updatedAt' },
      },
    },
    ...sortStages(search),
    { $limit: MAX_STATIONS + 1 },
  ];
}

/**
 * `currentTariff` : la période de la case `slot`, ou null sans grille. Pas de
 * `$project` : les autres champs du point restent lus par le `$group`.
 */
export function currentTariffStage(slot: number): Document {
  return {
    $addFields: {
      currentTariff: {
        $cond: [
          { $isArray: '$tariffHours' },
          { $arrayElemAt: ['$tariffPeriods', { $arrayElemAt: ['$tariffHours', slot] }] },
          null,
        ],
      },
    },
  };
}

/**
 * Après un `$group`, l'ordre de `$geoNear` est perdu : la distance est
 * toujours retriée. Au tri par prix, les stations sans prix connu passent
 * après les autres — `$sort` croissant mettrait leur `null` en tête. `_id`
 * départage les égalités, pour un ordre stable d'une requête à l'autre.
 */
function sortStages(search: StationSearch): Document[] {
  if (search.sort !== 'price') return [{ $sort: { distanceMeters: 1, _id: 1 } }];
  return [
    { $addFields: { hasPrice: { $ne: [{ $ifNull: ['$minPricePerKwh', null] }, null] } } },
    { $sort: { hasPrice: -1, minPricePerKwh: 1, distanceMeters: 1, _id: 1 } },
  ];
}

/** Réseaux de la zone et leur nombre de stations, puissance appliquée, réseau non. */
export function nearChargingBrandsPipeline(search: StationSearch): Document[] {
  return [
    geoNear(search, powerQuery(search)),
    { $match: { brand: { $type: 'string' } } },
    { $group: { _id: { brand: '$brand', station: { $ifNull: ['$stationId', '$_id'] } } } },
    { $group: { _id: '$_id.brand', stationCount: { $sum: 1 } } },
  ];
}

function powerQuery(search: StationSearch): Document {
  return search.minPowerKw === null ? {} : { powerKw: { $gte: search.minPowerKw } };
}
