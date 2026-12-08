import type {
  ChargeFee,
  ChargeOffer,
  ChargingStation,
  EnergyCode,
  FavoriteFuel,
  FavoriteStationDetails,
  FavoriteStationDetailsList,
  FuelCode,
  FuelPrice,
  FuelStation,
  FuelStationSearchResult,
  RestockChanceLevel,
  ShortageRiskLevel,
} from './backend/client.js';
import { formatParisDateTime, formatParisDay } from './format-time.js';

/**
 * Mise en forme des réponses carburant pour un lecteur qui est un modèle.
 *
 * Même parti pris que `format.ts` : du texte compact plutôt que le JSON du
 * backend, en gardant toujours l'identifiant officiel de la station — c'est la
 * clé de add_favorite_station / remove_favorite_station.
 *
 * Les dates sont rendues en **heure de Paris** (cf. `format-time.ts`).
 */

const FUEL_LABELS: Record<FuelCode, string> = {
  gazole: 'Gazole',
  e10: 'SP95-E10',
  sp98: 'SP98',
  sp95: 'SP95',
  e85: 'E85',
  gplc: 'GPLc',
};

export function fuelLabel(code: FuelCode): string {
  return FUEL_LABELS[code];
}

const SHORTAGE_LEVELS: Record<ShortageRiskLevel, string> = {
  low: 'faible',
  elevated: 'élevé',
  likely: 'probable',
};

const RESTOCK_LEVELS: Record<RestockChanceLevel, string> = {
  unlikely: 'peu probable',
  possible: 'possible',
  likely: 'probable',
};

function percent(probability: number): string {
  return `${Math.round(probability * 100)} %`;
}

/**
 * Une ligne par carburant : prix et date de déclaration, ou rupture.
 * « ancien » reprend le verdict du backend (`isStale`), sans le recalculer.
 */
export function formatFuelPrice(fuel: FuelPrice): string {
  const label = fuelLabel(fuel.code);
  if (!fuel.available) {
    const since = fuel.shortageSince === null ? '' : ` depuis ${formatParisDateTime(fuel.shortageSince)}`;
    return `${label} : RUPTURE${since}`;
  }
  const price = fuel.price === null ? 'prix inconnu' : `${fuel.price.toFixed(3)} €/L`;
  const stale = fuel.isStale ? 'ANCIEN, ' : '';
  return `${label} : ${price} (${stale}déclaré ${formatParisDateTime(fuel.updatedAt)})`;
}

function roadLabel(roadType: FuelStation['roadType']): string | null {
  if (roadType === 'A') return 'autoroute';
  return null;
}

type StationIdentity = Pick<FuelStation, 'brand' | 'name' | 'address' | 'postcode' | 'city' | 'roadType'>;

/** « TotalEnergies — 12 avenue Félix Faure, 69003 Lyon » (le nom OSM ne sert que sans enseigne). */
function stationTitle(station: StationIdentity): string {
  const label = station.brand ?? station.name ?? 'Enseigne inconnue';
  const road = roadLabel(station.roadType);
  return `${label} — ${station.address}, ${station.postcode} ${station.city}${road ? ` (${road})` : ''}`;
}

/**
 * Avec un filtre `fuel`, seul ce carburant est affiché : c'est la question
 * posée, et les autres prix coûteraient des jetons pour rien.
 */
export function formatFuelStation(station: FuelStation, fuel: FuelCode | undefined): string {
  const fuels = fuel === undefined ? station.fuels : station.fuels.filter((f) => f.code === fuel);
  const lines = [
    `- ${stationTitle(station)} — ${station.distanceKm.toFixed(1)} km${station.isFavorite ? ' — FAVORITE' : ''}`,
    `  id: ${station.id}`,
    ...(fuels.length === 0
      ? ['  aucun carburant déclaré']
      : fuels.map((f) => `  ${formatFuelPrice(f)}`)),
  ];
  return lines.join('\n');
}

export interface FuelSearchDisplay {
  radiusKm: number;
  fuel: EnergyCode | undefined;
  minPowerKw?: number;
  limit: number;
}

export function formatFuelStationSearch(
  result: FuelStationSearchResult,
  display: FuelSearchDisplay,
): string {
  if (display.fuel === 'electricite') return formatChargingStationSearch(result, display);
  return formatLiquidFuelSearch(result, { ...display, fuel: display.fuel });
}

function formatLiquidFuelSearch(
  result: FuelStationSearchResult,
  display: FuelSearchDisplay & { fuel: FuelCode | undefined },
): string {
  const shown = result.stations.slice(0, display.limit);
  const total = result.truncated ? `plus de ${result.stations.length}` : String(result.stations.length);

  const header = [
    `${total} station(s) dans un rayon de ${display.radiusKm} km` +
      (display.fuel === undefined ? '' : ` vendant du ${fuelLabel(display.fuel)}`) +
      (shown.length < result.stations.length ? `, les ${shown.length} premières affichées.` : '.'),
    `Dernier import du flux officiel : ${formatParisDateTime(result.lastImportAt)} (heure de Paris). ` +
      `Un prix déclaré il y a plus de ${result.staleAfterHours} h est marqué ANCIEN.`,
  ];
  if (result.brands.length > 0) {
    header.push(
      'Enseignes dans la zone : ' +
        result.brands.map((b) => `${b.brand} (${b.stationCount})`).join(', ') +
        ' — source © contributeurs OpenStreetMap (ODbL).',
    );
  }

  if (shown.length === 0) {
    return [...header, '', 'Aucune station ne correspond. Élargir le rayon ou retirer un filtre.'].join('\n');
  }
  return [...header, '', ...shown.map((station) => formatFuelStation(station, display.fuel))].join('\n');
}

// --- Bornes de recharge (fuel=electricite) ------------------------------------

const CONNECTOR_LABELS: Record<ChargeOffer['connectors'][number], string> = {
  type2: 'Type 2',
  ccs: 'Combo CCS',
  chademo: 'CHAdeMO',
  ef: 'prise domestique',
  other: 'autre prise',
};

/** 0.59, 0.349 : au plus trois décimales, sans zéros inutiles. */
function amount(value: number): string {
  return String(Number(value.toFixed(3)));
}

/**
 * Le backend donne les frais horaires par heure ; les opérateurs les affichent
 * à la minute. La congestion ne s'applique que station saturée et batterie
 * assez pleine — et aucune source ne dit si la station l'est en ce moment.
 */
export function formatChargeFee(fee: ChargeFee): string {
  if (fee.kind === 'flat') return `+ ${amount(fee.price)} € par recharge`;
  return `+ ${amount(fee.price / 60)} €/min ${feeCondition(fee)}${feeWindow(fee)}`;
}

function feeCondition(fee: ChargeFee): string {
  if (fee.kind === 'time') return 'de charge';
  if (fee.kind === 'parking') return 'd’occupation';
  const conditions = [
    `station saturée${fee.minOccupancyPercent !== null ? ` (≥ ${fee.minOccupancyPercent} %)` : ''}`,
    ...(fee.minBatteryPercent !== null ? [`batterie ≥ ${fee.minBatteryPercent} %`] : []),
  ];
  return `si ${conditions.join(' et ')}`;
}

function feeWindow(fee: ChargeFee): string {
  const { afterMinutes: after, untilMinutes: until } = fee;
  if (after && until) return ` de ${after} à ${until} min`;
  if (until) return ` les ${until} premières min`;
  return after ? ` après ${after} min` : '';
}

/**
 * « 4 × 150 kW (Combo CCS) : 0.59 €/kWh TTC (déclaré) + 0.1 €/min d’occupation
 * après 45 min ». La provenance du prix est dite : un prix lu dans le texte
 * libre de l'aménageur est « à vérifier ». Prix et frais sont ceux de l'heure
 * de la recherche (cf. l'en-tête) ; un prix qui change selon l'heure donne sa
 * fourchette de la semaine.
 */
export function formatChargeOffer(offer: ChargeOffer): string {
  const power = offer.powerKw === null ? 'puissance inconnue' : `${amount(offer.powerKw)} kW`;
  const connectors = offer.connectors.map((code) => CONNECTOR_LABELS[code]).join(', ');
  const head = `${offer.count} × ${power}${connectors ? ` (${connectors})` : ''}`;

  let price: string;
  if (offer.pricePerKwh === 0 || (offer.free && offer.pricePerKwh === null)) price = 'gratuit';
  else if (offer.pricePerKwh === null) price = 'tarif non communiqué';
  else {
    const source = offer.priceSource === 'qualicharge' ? 'déclaré par l’opérateur' : 'lu dans le tarif publié, à vérifier';
    price = `${amount(offer.pricePerKwh)} €/kWh TTC (${source})`;
    const range = offer.pricePerKwhRange;
    if (range !== null) price += `, de ${amount(range.min)} à ${amount(range.max)} €/kWh selon l’heure`;
  }
  return [
    `${head} : ${price}`,
    ...offer.fees.map(formatChargeFee),
    ...(offer.feesVaryByHour ? ['(frais variables selon l’heure)'] : []),
  ].join(' ');
}

/**
 * Pas d'identifiant : aucun outil ne prend une borne en argument (les favoris
 * et leurs alertes ne concernent que les carburants), et l'afficher inviterait
 * l'agent à tenter add_favorite_station.
 */
export function formatChargingStation(station: ChargingStation): string {
  const label = station.brand ?? station.name ?? 'Réseau inconnu';
  const power = station.maxPowerKw === null ? '' : `, jusqu’à ${amount(station.maxPowerKw)} kW`;
  const texts = [...new Set(station.offers.map((o) => o.tariffText).filter((t): t is string => t !== null))];
  const urls = [...new Set(station.offers.map((o) => o.tariffUrl).filter((u): u is string => u !== null))];
  return [
    `- ${label} — ${station.address || 'adresse inconnue'} — ${station.distanceKm.toFixed(1)} km — ` +
      `${station.pointCount} point(s)${power}`,
    ...station.offers.map((offer) => `  ${formatChargeOffer(offer)}`),
    ...texts.map((text) => `  tarif publié : « ${text} »`),
    ...urls.map((url) => `  grille tarifaire : ${url}`),
    `  opérateur : ${station.operator ?? 'inconnu'} — données de l’aménageur du ${formatParisDay(station.updatedAt)}`,
  ].join('\n');
}

function formatChargingStationSearch(result: FuelStationSearchResult, display: FuelSearchDisplay): string {
  const stations = result.chargingStations;
  const shown = stations.slice(0, display.limit);
  const total = result.truncated ? `plus de ${stations.length}` : String(stations.length);
  const power = display.minPowerKw === undefined ? '' : ` avec des bornes d’au moins ${display.minPowerKw} kW`;

  const header = [
    `${total} station(s) de recharge dans un rayon de ${display.radiusKm} km${power}` +
      (shown.length < stations.length ? `, les ${shown.length} premières affichées.` : '.'),
    `Dernier import de la base IRVE : ${formatParisDateTime(result.lastImportAt)} (heure de Paris). ` +
      'Prix de l’énergie TTC au kWh, hors abonnement ; les frais de temps ou de stationnement sont ' +
      'donnés à part. Points identiques regroupés (« 4 × 150 kW »).',
    `Prix et frais à l’heure de la recherche : ${formatParisDateTime(result.priceAt)} (heure de Paris) — ` +
      'certains tarifs changent selon l’heure, leur fourchette est donnée.',
  ];
  if (result.brands.length > 0) {
    header.push(
      'Réseaux dans la zone : ' +
        result.brands.map((b) => `${b.brand} (${b.stationCount})`).join(', ') +
        ' — source base IRVE, data.gouv.fr (Licence Ouverte).',
    );
  }

  if (shown.length === 0) {
    return [
      ...header,
      '',
      'Aucune borne ne correspond. Élargir le rayon, baisser minPowerKw ou retirer le filtre de réseau.',
    ].join('\n');
  }
  return [...header, '', ...shown.map(formatChargingStation)].join('\n');
}

/**
 * Une prévision n'est jamais une date : le modèle dit « un événement survient
 * dans les 24 h », d'où le seul énoncé honnête, « avant <fin de l'horizon> ».
 */
export function formatFavoriteFuel(fuel: FavoriteFuel): string {
  const base = formatFuelPrice(fuel);
  if (fuel.available) {
    const outlook = fuel.shortageOutlook;
    if (outlook === null) return `${base} — pas de prévision de rupture`;
    return (
      `${base} — risque de rupture avant ${formatParisDateTime(outlook.horizonEnd)} : ` +
      `${percent(outlook.risk)} (${SHORTAGE_LEVELS[outlook.level]})`
    );
  }
  const outlook = fuel.restockOutlook;
  if (outlook === null) return `${base} — pas de prévision de retour`;
  return (
    `${base} — retour à la pompe avant ${formatParisDateTime(outlook.horizonEnd)} : ` +
    `${percent(outlook.probability)} (${RESTOCK_LEVELS[outlook.level]})`
  );
}

function formatFavoriteStation(favorite: FavoriteStationDetails): string {
  const added = `ajoutée le ${formatParisDay(favorite.addedAt)}`;
  if (favorite.station === null) {
    return [
      `- Station ${favorite.id} — absente du flux officiel actuellement (${added})`,
      `  id: ${favorite.id}`,
    ].join('\n');
  }
  const { station } = favorite;
  return [
    `- ${stationTitle(station)} (${added})`,
    `  id: ${favorite.id} | position: ${station.latitude}, ${station.longitude}`,
    ...(station.fuels.length === 0
      ? ['  aucun carburant déclaré']
      : station.fuels.map((f) => `  ${formatFavoriteFuel(f)}`)),
  ].join('\n');
}

export function formatFavoriteStations(list: FavoriteStationDetailsList): string {
  if (list.stations.length === 0) {
    return (
      'Aucune station favorite. Trouver une station avec find_fuel_stations, puis ' +
      "l'ajouter avec add_favorite_station(id)."
    );
  }
  const header = [
    `${list.stations.length} station(s) favorite(s), de la plus récente à la plus ancienne. ` +
      'Heures de Paris.',
    `Prévisions à ${list.forecast.horizonHours} h : risque de rupture pour un carburant disponible ` +
      `(élevé ≥ ${percent(list.forecast.elevatedThreshold)}, probable ≥ ${percent(list.forecast.likelyThreshold)}), ` +
      `chance de retour pour un carburant en rupture ` +
      `(possible ≥ ${percent(list.restockForecast.possibleThreshold)}, probable ≥ ${percent(list.restockForecast.likelyThreshold)}).`,
  ];
  return [...header, '', ...list.stations.map(formatFavoriteStation)].join('\n');
}
