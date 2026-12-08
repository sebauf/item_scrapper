import type {
  BrandCount,
  ChargeFee,
  ChargeOffer,
  ChargingStation,
  ConnectorType,
  FavoriteFuel,
  FuelCode,
  FuelPrice,
  FuelStation,
  RestockChanceLevel,
  RestockOutlook,
  ShortageOutlook,
  ShortageRiskLevel,
} from './api';
import { DISPLAY_TIME_ZONE, formatHour } from './format';

/**
 * Logique d'affichage de la carte des carburants — tout ce qui se teste sans
 * navigateur ni carte.
 *
 * Le backend juge déjà la disponibilité et la fraîcheur (`available`,
 * `isStale`) ; ce module ne décide que de la présentation : libellés, URL,
 * format des prix, couleur des repères.
 */

/** Ordre d'affichage : du plus vendu au plus rare. */
export const FUEL_CODES: readonly FuelCode[] = ['gazole', 'e10', 'sp98', 'sp95', 'e85', 'gplc'];

export const FUEL_LABELS: Record<FuelCode, string> = {
  gazole: 'Gazole',
  e10: 'SP95-E10',
  sp98: 'SP98',
  sp95: 'SP95',
  e85: 'E85',
  gplc: 'GPLc',
};

/**
 * L'électricité est un choix du sélecteur de carburant, mais pas un
 * `FuelCode` : elle a ses propres données (bornes IRVE, prix au kWh), et
 * « Tous » ne la comprend pas — un prix au kWh ne se compare pas à un prix au
 * litre.
 */
export const ELECTRICITY = 'electricite';
export type EnergyChoice = FuelCode | typeof ELECTRICITY;

/** Paliers du filtre de puissance (kW) : recharge accélérée, rapide, ultra-rapide. */
export const POWER_OPTIONS = [22, 50, 150] as const;

export const RADIUS_OPTIONS = [5, 10, 20, 30] as const;
export const DEFAULT_RADIUS_KM = 10;
export const DEFAULT_FUEL: FuelCode = 'gazole';
/**
 * Enseigne affichée à la première visite. Libellé exact du pipeline
 * (`BRAND_ALIASES` y ramène « Total », « Total Access »…) : le backend compare
 * à l'identique.
 */
export const DEFAULT_BRAND = 'TotalEnergies';
/** Même borne que le backend (`MAX_BRAND_LENGTH`) : au-delà, il refuserait. */
const MAX_BRAND_LENGTH = 60;

/** Centre affiché tant que l'utilisateur n'a pas donné sa position. */
export const DEFAULT_CENTER = { lat: 48.8566, lng: 2.3522, label: 'Paris' } as const;

export type FuelSort = 'price' | 'distance';

export interface FuelSearchParams {
  lat: number;
  lng: number;
  radiusKm: number;
  /** null = tous les carburants (électricité exclue). */
  fuel: EnergyChoice | null;
  sort: FuelSort;
  /** null = toutes les enseignes. */
  brand: string | null;
  /** Puissance minimale des bornes, en kW ; null = toutes. Électricité seulement. */
  minPowerKw: number | null;
  /** Faux tant que la position est celle par défaut, pas celle de l'utilisateur. */
  located: boolean;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isFuelCode(value: string): value is FuelCode {
  return (FUEL_CODES as readonly string[]).includes(value);
}

/** Enseigne par défaut d'un choix : TotalEnergies pour les carburants, toutes pour l'électricité. */
export function defaultBrandFor(fuel: EnergyChoice | null): string | null {
  return fuel === ELECTRICITY ? null : DEFAULT_BRAND;
}

/**
 * Lecture indulgente de l'URL : une valeur aberrante retombe sur le défaut
 * (cf. search-params.ts). Le backend, lui, refuserait — on ne lui transmet
 * donc que ce qui sort d'ici.
 *
 * `fuel=all` désigne « tous les carburants » : l'absence du paramètre vaut
 * Gazole, pour qu'une première visite affiche directement des prix sur la carte.
 * Même convention pour `brand=all` : l'absence vaut TotalEnergies — sauf pour
 * l'électricité, dont les réseaux (Tesla, Ionity…) ne sont pas ceux des
 * stations-service : l'absence y vaut « tous les réseaux ».
 *
 * `power` (22, 50 ou 150) n'a de sens que pour l'électricité ; ailleurs, il est
 * ignoré, comme le backend le refuserait.
 *
 * Une enseigne inconnue n'est pas « aberrante » : la liste dépend de la zone,
 * on ne peut pas la valider ici. Elle est transmise telle quelle et donnera au
 * pire une liste vide, que l'écran explique.
 */
export function parseFuelSearchParams(
  sp: Record<string, string | string[] | undefined>,
): FuelSearchParams {
  const lat = parseFloat(first(sp.lat) ?? '');
  const lng = parseFloat(first(sp.lng) ?? '');
  const located =
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  const radiusRaw = Number(first(sp.radius));
  const radiusKm = (RADIUS_OPTIONS as readonly number[]).includes(radiusRaw)
    ? radiusRaw
    : DEFAULT_RADIUS_KM;

  const fuelRaw = first(sp.fuel) ?? '';
  const fuel: EnergyChoice | null =
    fuelRaw === 'all'
      ? null
      : fuelRaw === ELECTRICITY || isFuelCode(fuelRaw)
        ? fuelRaw
        : DEFAULT_FUEL;

  // Sans carburant, aucun prix à comparer : le tri par prix n'existe pas.
  const sort: FuelSort = fuel !== null && first(sp.sort) !== 'distance' ? 'price' : 'distance';

  const brandRaw = (first(sp.brand) ?? '').trim();
  const brand =
    brandRaw === 'all'
      ? null
      : brandRaw === '' || brandRaw.length > MAX_BRAND_LENGTH
        ? defaultBrandFor(fuel)
        : brandRaw;

  const powerRaw = Number(first(sp.power));
  const minPowerKw =
    fuel === ELECTRICITY && (POWER_OPTIONS as readonly number[]).includes(powerRaw) ? powerRaw : null;

  return {
    lat: located ? lat : DEFAULT_CENTER.lat,
    lng: located ? lng : DEFAULT_CENTER.lng,
    radiusKm,
    fuel,
    sort,
    brand,
    minPowerKw,
    located,
  };
}

/** 4 décimales ≈ 11 m : assez précis pour une station, et des URL lisibles. */
function round(coordinate: number): string {
  return coordinate.toFixed(4);
}

/** Query string de l'API backend — toujours complète, jamais de défaut implicite. */
export function buildFuelApiQuery(params: FuelSearchParams): string {
  const sp = new URLSearchParams({
    lat: round(params.lat),
    lng: round(params.lng),
    radiusKm: String(params.radiusKm),
    sort: params.sort,
  });
  if (params.fuel !== null) sp.set('fuel', params.fuel);
  if (params.brand !== null) sp.set('brand', params.brand);
  if (params.fuel === ELECTRICITY && params.minPowerKw !== null) {
    sp.set('minPowerKw', String(params.minPowerKw));
  }
  return `?${sp.toString()}`;
}

/** URL de la page, défauts omis pour garder des liens courts. */
export function buildFuelPageHref(params: Partial<FuelSearchParams>): string {
  const sp = new URLSearchParams();
  if (params.located && params.lat !== undefined && params.lng !== undefined) {
    sp.set('lat', round(params.lat));
    sp.set('lng', round(params.lng));
  }
  if (params.radiusKm !== undefined && params.radiusKm !== DEFAULT_RADIUS_KM) {
    sp.set('radius', String(params.radiusKm));
  }
  if (params.fuel === null) sp.set('fuel', 'all');
  else if (params.fuel !== undefined && params.fuel !== DEFAULT_FUEL) sp.set('fuel', params.fuel);
  if (params.fuel !== null && params.sort === 'distance') sp.set('sort', 'distance');
  const defaultBrand = defaultBrandFor(params.fuel ?? null);
  if (params.brand !== undefined && params.brand !== defaultBrand) {
    sp.set('brand', params.brand ?? 'all');
  }
  if (params.fuel === ELECTRICITY && params.minPowerKw != null) {
    sp.set('power', String(params.minPowerKw));
  }
  const qs = sp.toString();
  return qs ? `/fuel?${qs}` : '/fuel';
}

/**
 * Lien d'un bouton de carburant. Passer des carburants à l'électricité (ou
 * l'inverse) change d'univers : l'enseigne revient au défaut du nouveau choix
 * — TotalEnergies n'a que quelques bornes, et un réseau de recharge ne vend
 * pas de gazole — et le filtre de puissance tombe.
 */
export function buildFuelChoiceHref(params: FuelSearchParams, fuel: EnergyChoice | null): string {
  const crossing = (params.fuel === ELECTRICITY) !== (fuel === ELECTRICITY);
  return buildFuelPageHref({
    ...params,
    fuel,
    brand: crossing ? defaultBrandFor(fuel) : params.brand,
    minPowerKw: fuel === ELECTRICITY ? params.minPowerKw : null,
  });
}

/** Prix à la pompe : trois décimales, comme sur les totems des stations. */
export function formatLiterPrice(price: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(price);
}

export function formatDistance(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`;
}

function comparable(value: string): string {
  return value.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

/**
 * Libellé d'une station : l'enseigne en titre, et le nom OpenStreetMap en
 * complément seulement s'il apporte quelque chose — « Carrefour » sous
 * « Carrefour » est du bruit, « Aire de Saint-Rémy (A31) » ne l'est pas.
 *
 * Sans enseigne (station absente d'OSM, ~5 %), le nom tient lieu de titre ;
 * sans l'un ni l'autre, on le dit plutôt que d'inventer.
 */
export function stationLabel(
  station: Pick<FuelStation, 'brand' | 'name'>,
): { title: string; detail: string | null } {
  const { brand, name } = station;
  if (brand === null) return { title: name ?? 'Enseigne inconnue', detail: null };
  const redundant = name === null || comparable(name) === comparable(brand);
  return { title: brand, detail: redundant ? null : name };
}

/**
 * Options du sélecteur d'enseigne : celles que l'API a trouvées dans la zone,
 * plus l'enseigne choisie si elle n'y est pas — sinon le `<select>` afficherait
 * une autre valeur que celle réellement filtrée.
 */
export function brandOptions(brands: BrandCount[], selected: string | null): BrandCount[] {
  if (selected === null || brands.some((entry) => entry.brand === selected)) return brands;
  return [...brands, { brand: selected, stationCount: 0 }].sort((a, b) =>
    a.brand.localeCompare(b.brand, 'fr', { sensitivity: 'base' }),
  );
}

/**
 * Lien Google Maps vers une station (API « Maps URLs », sans clé ni quota) :
 * ouvre l'application sur mobile, le site sinon.
 *
 * Recherche **textuelle** « enseigne, adresse, code postal ville » : Google la
 * résout en fiche de lieu (la station elle-même, avec son nom et ses horaires),
 * d'où l'itinéraire mène à l'entrée de la station plutôt qu'à un point GPS.
 * L'enseigne aide à tomber sur la station plutôt que sur le simple numéro de
 * rue — utile pour les adresses vagues (« RN 7 », « Centre commercial »).
 *
 * Sans adresse dans le flux officiel, on se rabat sur les coordonnées : une
 * épingle exacte vaut mieux qu'une recherche sur la seule ville.
 */
export function googleMapsUrl(
  station: Pick<FuelStation, 'brand' | 'name' | 'address' | 'latitude' | 'longitude'> &
    Partial<Pick<FuelStation, 'postcode' | 'city'>>,
): string {
  const address = station.address.trim();
  // Une borne IRVE n'a qu'une adresse d'un seul tenant, code postal compris.
  const locality = `${station.postcode ?? ''} ${station.city ?? ''}`.trim();
  const query = address
    ? [station.brand ?? station.name, address, locality]
        .filter((part): part is string => Boolean(part))
        .join(', ')
    : `${station.latitude},${station.longitude}`;
  const sp = new URLSearchParams({ api: '1', query });
  return `https://www.google.com/maps/search/?${sp.toString()}`;
}

export function fuelOf(station: FuelStation, code: FuelCode): FuelPrice | null {
  return station.fuels.find((fuel) => fuel.code === code) ?? null;
}

export type PriceTier = 'low' | 'mid' | 'high';

/**
 * Classe un prix par rapport aux autres stations affichées : tiers le moins
 * cher, tiers médian, tiers le plus cher. C'est une comparaison locale, pas un
 * jugement absolu — un prix « bas » à Paris peut être élevé ailleurs.
 *
 * Seuls les prix disponibles servent de référence ; moins de trois, et il n'y
 * a rien à classer.
 */
export function priceTiers(
  stations: FuelStation[],
  code: FuelCode,
): (price: number) => PriceTier | null {
  return tiersOf(
    stations
      .map((station) => fuelOf(station, code))
      .filter((fuel): fuel is FuelPrice => fuel !== null && fuel.available && fuel.price !== null)
      .map((fuel) => fuel.price as number),
  );
}

function tiersOf(unsorted: number[]): (price: number) => PriceTier | null {
  const prices = [...unsorted].sort((a, b) => a - b);
  if (prices.length < 3) return () => null;

  const lowMax = prices[Math.floor((prices.length - 1) / 3)];
  const midMax = prices[Math.floor((2 * (prices.length - 1)) / 3)];
  return (price) => (price <= lowMax ? 'low' : price <= midMax ? 'mid' : 'high');
}

// --- Bornes de recharge (fuel=electricite) ------------------------------------

export const CONNECTOR_LABELS: Record<ConnectorType, string> = {
  type2: 'Type 2',
  ccs: 'Combo CCS',
  chademo: 'CHAdeMO',
  ef: 'Prise domestique',
  other: 'Autre prise',
};

const euros = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});

/** « 0,52 €/kWh » — deux décimales, trois quand le tarif en a (0,349 €). */
export function formatKwhPrice(price: number): string {
  return `${euros.format(price)}/kWh`;
}

/** « 22 kW », « 7,4 kW ». */
export function formatPower(kw: number): string {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(kw)} kW`;
}

/**
 * Frais hors énergie, en plus du prix au kWh. Le backend les donne par heure ;
 * les opérateurs les affichent à la minute (« 0,10 €/min après 45 min »), qui
 * est l'unité dans laquelle on raisonne devant la borne.
 *
 * La congestion (Tesla surtout) ne s'applique que station saturée et batterie
 * assez pleine : ses seuils font partie du frais. On ne sait pas si la station
 * l'est en ce moment — aucune source ouverte ne publie son taux d'occupation.
 */
export function formatFee(fee: ChargeFee): string {
  if (fee.kind === 'flat') return `+ ${euros.format(fee.price)} par recharge`;
  return `+ ${euros.format(fee.price / 60)}/min ${feeCondition(fee)}${feeWindow(fee)}`;
}

function feeCondition(fee: ChargeFee): string {
  if (fee.kind === 'time') return 'de charge';
  if (fee.kind === 'parking') return 'd’occupation';
  // Espaces insécables : « ≥ » ne doit pas finir seul une ligne.
  const atLeast = (percent: number) => `≥\u00a0${percent}\u00a0%`;
  const conditions = [
    `station saturée${fee.minOccupancyPercent !== null ? ` (${atLeast(fee.minOccupancyPercent)})` : ''}`,
    ...(fee.minBatteryPercent !== null ? [`batterie ${atLeast(fee.minBatteryPercent)}`] : []),
  ];
  return `si ${conditions.join(' et ')}`;
}

/** « après 10 min », « de 10 à 40 min », « les 40 premières min ». */
function feeWindow(fee: ChargeFee): string {
  const { afterMinutes: after, untilMinutes: until } = fee;
  if (after && until) return `, de ${after} à ${until} min`;
  if (until) return `, les ${until} premières min`;
  return after ? `, après ${after} min` : '';
}

/** Mention sous les frais d'une offre dont les frais changent selon l'heure. */
export const FEES_VARY_LABEL = 'Frais variables selon l’heure';

function isFree(offer: Pick<ChargeOffer, 'free' | 'pricePerKwh'>): boolean {
  return offer.pricePerKwh === 0 || (offer.free && offer.pricePerKwh === null);
}

/**
 * Prix d'une offre, ou ce qu'on en sait. Un prix qui change selon l'heure
 * dit l'heure à laquelle il vaut (`priceAt`, instant de la recherche, heure de
 * Paris) : la page peut rester ouverte longtemps.
 */
export function offerPriceLabel(offer: ChargeOffer, priceAt: string | null = null): string {
  if (isFree(offer)) return 'Gratuit';
  if (offer.pricePerKwh === null) return 'Tarif non communiqué';
  const at = offer.pricePerKwhRange !== null && priceAt !== null ? ` à ${formatHour(priceAt)}` : '';
  return `${formatKwhPrice(offer.pricePerKwh)}${at}`;
}

const kwhAmount = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

/** « 0,22–0,53 €/kWh selon l'heure », null si le prix ne change pas. */
export function offerPriceRangeLabel(offer: Pick<ChargeOffer, 'pricePerKwhRange'>): string | null {
  const range = offer.pricePerKwhRange;
  if (range === null) return null;
  return `${kwhAmount.format(range.min)}–${kwhAmount.format(range.max)} €/kWh selon l’heure`;
}

/** « 12 × 22 kW · Type 2, Combo CCS » */
export function offerSummary(offer: ChargeOffer): string {
  const power = offer.powerKw === null ? 'puissance inconnue' : formatPower(offer.powerKw);
  const connectors = offer.connectors.map((code) => CONNECTOR_LABELS[code]).join(', ');
  return [`${offer.count} × ${power}`, connectors].filter(Boolean).join(' · ');
}

export const PRICE_SOURCE_LABELS: Record<NonNullable<ChargeOffer['priceSource']>, string> = {
  qualicharge: 'Tarif déclaré par l’opérateur (QualiCharge)',
  irve: 'Prix lu dans le tarif publié (base IRVE), à vérifier sur place',
};

/**
 * Prix d'une station : celui de son offre la moins chère, précédé de « dès »
 * quand ses offres n'ont pas toutes le même prix. null si aucun prix connu.
 */
export function stationPriceLabel(station: Pick<ChargingStation, 'minPricePerKwh' | 'offers'>): string | null {
  const min = station.minPricePerKwh;
  if (min === null) return station.offers.some(isFree) ? 'Gratuit' : null;
  if (min === 0) return 'Gratuit';
  const varies = station.offers.some((offer) => offer.pricePerKwh !== min);
  return `${varies ? 'dès ' : ''}${formatKwhPrice(min)}`;
}

/** Tiers de prix entre les bornes affichées — même règle que `priceTiers`. */
export function chargingPriceTiers(stations: ChargingStation[]): (price: number) => PriceTier | null {
  return tiersOf(
    stations.map((station) => station.minPricePerKwh).filter((price): price is number => price !== null),
  );
}

/**
 * Texte du repère d'une borne : son prix le plus bas s'il est connu, sinon sa
 * puissance — c'est le second critère de choix, et il est presque toujours
 * renseigné (99 % des points, base IRVE du 08/12/2026).
 */
export function chargingPinLabel(station: Pick<ChargingStation, 'minPricePerKwh' | 'maxPowerKw'>): string | null {
  if (station.minPricePerKwh !== null) {
    return station.minPricePerKwh === 0 ? 'gratuit' : euros.format(station.minPricePerKwh);
  }
  return station.maxPowerKw === null ? null : formatPower(station.maxPowerKw);
}

// --- Prévision de rupture (page « Mes stations ») --------------------------------

const dayKey = new Intl.DateTimeFormat('fr-FR', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const clock = new Intl.DateTimeFormat('fr-FR', {
  timeZone: DISPLAY_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
});
const weekdayDate = new Intl.DateTimeFormat('fr-FR', {
  timeZone: DISPLAY_TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

/** Probabilité en pourcentage entier — au-delà, une précision que le modèle n'a pas. */
export function formatRisk(risk: number): string {
  if (risk > 0 && risk < 0.01) return '< 1 %';
  return `${Math.round(risk * 100)} %`;
}

/**
 * Échéance lisible, heure de Paris : « aujourd'hui à 18:30 », « demain à
 * 11:30 », sinon « le jeu. 7 nov. à 11:30 ».
 */
export function formatDeadline(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = clock.format(date);
  const day = dayKey.format(date);
  if (day === dayKey.format(now)) return `aujourd’hui à ${time}`;
  if (day === dayKey.format(new Date(now.getTime() + 86_400_000))) return `demain à ${time}`;
  return `le ${weekdayDate.format(date)} à ${time}`;
}

export const RISK_LEVEL_LABELS: Record<ShortageRiskLevel, string> = {
  low: 'Risque faible',
  elevated: 'Risque élevé',
  likely: 'Rupture probable',
};

/**
 * Phrase d'une prévision. Le modèle ne prédit pas une date mais une
 * probabilité sur 24 h : la seule date honnête est la fin de cet horizon, d'où
 * « avant… » / « d'ici… » plutôt qu'un « le … à … » qui promettrait une heure.
 */
export function outlookSentence(outlook: ShortageOutlook, now: Date = new Date()): string {
  const deadline = formatDeadline(outlook.horizonEnd, now);
  switch (outlook.level) {
    case 'likely':
      return `Rupture probable avant ${deadline}`;
    case 'elevated':
      return `Risque de rupture élevé d’ici ${deadline}`;
    case 'low':
      return `Pas de rupture attendue d’ici ${deadline}`;
  }
}

export const RESTOCK_LEVEL_LABELS: Record<RestockChanceLevel, string> = {
  unlikely: 'Retour peu probable',
  possible: 'Retour possible',
  likely: 'Retour probable',
};

/**
 * Phrase d'une prévision de réapprovisionnement — même règle que
 * `outlookSentence` : une échéance (« avant… »), jamais une heure de retour.
 */
export function restockSentence(outlook: RestockOutlook, now: Date = new Date()): string {
  const deadline = formatDeadline(outlook.horizonEnd, now);
  switch (outlook.level) {
    case 'likely':
      return `Retour probable avant ${deadline}`;
    case 'possible':
      return `Retour possible d’ici ${deadline}`;
    case 'unlikely':
      return `Retour peu probable d’ici ${deadline}`;
  }
}

/** Calcul le plus récent parmi des dates ISO (ou null), null si aucune. */
export function latestComputedAt(...dates: (string | null)[]): string | null {
  return dates.reduce<string | null>(
    (latest, date) => (date !== null && (latest === null || date > latest) ? date : latest),
    null,
  );
}

const LEVEL_RANK: Record<ShortageRiskLevel, number> = { low: 0, elevated: 1, likely: 2 };

/** Pire niveau parmi les carburants prévus d'une station, null si aucun. */
export function worstRiskLevel(fuels: FavoriteFuel[]): ShortageRiskLevel | null {
  return fuels.reduce<ShortageRiskLevel | null>((worst, fuel) => {
    const level = fuel.shortageOutlook?.level ?? null;
    if (level === null) return worst;
    return worst === null || LEVEL_RANK[level] > LEVEL_RANK[worst] ? level : worst;
  }, null);
}

/** Carburants dans l'ordre d'affichage habituel (du plus vendu au plus rare). */
export function sortFuels<T extends { code: FuelCode }>(fuels: T[]): T[] {
  return [...fuels].sort((a, b) => FUEL_CODES.indexOf(a.code) - FUEL_CODES.indexOf(b.code));
}
