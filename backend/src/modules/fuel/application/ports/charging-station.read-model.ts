import { StationSearch } from '../../domain/station-search';
import { BrandCount } from './fuel-station.read-model';

export const CHARGE_FEE_KINDS = ['time', 'parking', 'flat', 'congestion'] as const;
export type ChargeFeeKind = (typeof CHARGE_FEE_KINDS)[number];

export const PRICE_SOURCES = ['qualicharge', 'irve'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];

export const CONNECTOR_TYPES = ['type2', 'ccs', 'chademo', 'ef', 'other'] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

/** Un frais hors énergie, TTC, tel que l'import l'écrit. */
export interface ChargeFeeRow {
  kind: ChargeFeeKind;
  /** € par heure (`time`, `parking`, `congestion`) ou € par session (`flat`). */
  price: number;
  /** Durée de session à partir de laquelle il s'applique, null = dès le départ. */
  afterMinutes: number | null;
  /** Durée de session à partir de laquelle il cesse, null = jusqu'au bout. */
  untilMinutes: number | null;
  /** Congestion seulement : batterie au moins à ce pourcentage. */
  minBatteryPercent: number | null;
  /** Congestion seulement : station occupée au moins à ce pourcentage. */
  minOccupancyPercent: number | null;
}

/** Fourchette du prix au kWh d'un tarif qui change selon l'heure. */
export interface PriceRange {
  min: number;
  max: number;
}

/**
 * Un groupe de points de charge **identiques** d'une station : même
 * puissance, mêmes prises, même tarif. Un parking parisien compte jusqu'à 505
 * points (base IRVE du 08/12/2026) : une ligne par point serait illisible.
 */
export interface ChargeOfferRow {
  /** Nombre de points de charge du groupe. */
  count: number;
  /** null si l'aménageur ne l'a pas renseignée. */
  powerKw: number | null;
  connectors: ConnectorType[];
  free: boolean;
  /**
   * Prix de l'énergie TTC **à l'heure de la recherche** (cf. tariff-hour.ts),
   * null si aucune source ne le donne.
   */
  pricePerKwh: number | null;
  priceSource: PriceSource | null;
  /** Null si le prix ne change pas selon l'heure. */
  pricePerKwhRange: PriceRange | null;
  /** Frais à l'heure de la recherche. */
  fees: ChargeFeeRow[];
  /** Les frais ne sont pas les mêmes à toute heure de la semaine. */
  feesVaryByHour: boolean;
  tariffText: string | null;
  tariffUrl: string | null;
}

/**
 * Une station de recharge (`id_station_itinerance`) et ceux de ses points qui
 * répondent à la recherche (puissance minimale), regroupés en offres.
 */
export interface ChargingStationRow {
  id: string;
  name: string | null;
  /** Réseau unifié (« Tesla », « Ionity »…), d'après `nom_enseigne` de l'IRVE. */
  brand: string | null;
  operator: string | null;
  address: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  /** Points de charge retenus (somme des `count` des offres). */
  pointCount: number;
  /** Plus puissante des offres retenues, null si aucune puissance connue. */
  maxPowerKw: number | null;
  /**
   * Moins chère des offres retenues à l'heure de la recherche, null si aucun
   * prix connu — c'est elle que trie `sort=price`.
   */
  minPricePerKwh: number | null;
  /** Dernière mise à jour déclarée par l'aménageur — pas la date de notre import. */
  updatedAt: Date | null;
  /** De la plus puissante à la moins puissante. */
  offers: ChargeOfferRow[];
}

export interface NearbyChargingStations {
  /** Déjà triées selon `StationSearch.sort`, au plus `MAX_STATIONS`. */
  chargingStations: ChargingStationRow[];
  truncated: boolean;
  /** Réseaux de la zone avec leur nombre de stations, filtre réseau non appliqué. */
  brands: BrandCount[];
  /** Dernier import de la base IRVE, null sur une base vide. */
  lastImportAt: Date | null;
}

/** Recherche de bornes + l'instant auquel lire les tarifs selon l'heure. */
export interface ChargingStationQuery {
  search: StationSearch;
  priceAt: Date;
}

/**
 * Port de lecture des bornes de recharge. `charging_stations` (un document par
 * point de charge) est écrite par le pipeline ; le backend ne fait que la lire.
 */
export abstract class ChargingStationReadModel {
  abstract findNear(query: ChargingStationQuery): Promise<NearbyChargingStations>;
}
