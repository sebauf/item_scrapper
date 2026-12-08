import { Injectable } from '@nestjs/common';
import { UserId } from 'src/shared/domain/user-id';
import { FavoriteStationRepository } from '../../domain/favorite-station.repository';
import { FuelType } from '../../domain/fuel-type';
import { isStale, STALE_AFTER_HOURS } from '../../domain/freshness-policy';
import { RawStationSearch, StationSearch } from '../../domain/station-search';
import { ChargingStationReadModel, ChargingStationRow } from '../ports/charging-station.read-model';
import {
  BrandCount,
  FuelPriceRow,
  FuelStationReadModel,
  FuelStationRow,
} from '../ports/fuel-station.read-model';

export interface FuelPriceView {
  code: FuelType;
  price: number | null;
  updatedAt: string | null;
  available: boolean;
  shortageSince: string | null;
  /** Verdict de la politique de fraîcheur, déjà appliqué. */
  isStale: boolean;
}

export interface FuelStationView extends Omit<FuelStationRow, 'fuels'> {
  fuels: FuelPriceView[];
  /**
   * Station favorite **de l'utilisateur qui cherche** — c'est aussi elle que
   * surveille l'alerte de réapprovisionnement.
   */
  isFavorite: boolean;
}

export interface ChargingStationView extends Omit<ChargingStationRow, 'updatedAt'> {
  updatedAt: string | null;
}

export interface FuelStationSearchResult {
  /** Stations-service — vide quand la recherche porte sur l'électricité. */
  stations: FuelStationView[];
  /** Bornes de recharge — vide sauf quand la recherche porte sur l'électricité. */
  chargingStations: ChargingStationView[];
  truncated: boolean;
  /** Enseignes de la zone, filtre enseigne non appliqué — pour le sélecteur. */
  brands: BrandCount[];
  lastImportAt: string | null;
  /** Seuil appliqué pour `isStale`, pour que l'écran puisse l'expliquer. */
  staleAfterHours: number;
  /**
   * Bornes seulement : instant auquel les tarifs qui changent selon l'heure
   * ont été lus (celui de la requête) — null pour les carburants.
   */
  priceAt: string | null;
}

/**
 * Stations autour d'un point, avec la fraîcheur de chaque prix déjà jugée et
 * l'état favori de chacune pour `owner` — ou, pour `fuel=electricite`, les
 * bornes de recharge autour de ce point (autre collection, ni favori ni
 * fraîcheur : ce sont des données statiques, datées par l'aménageur).
 *
 * Le favori est marqué ici plutôt que joint dans l'agrégation `$geoNear` : la
 * liste des favorites tient en quelques entrées, et le read model reste une
 * lecture pure de `fuel_stations`.
 *
 * `now` est un paramètre plutôt qu'un `new Date()` enfoui : c'est ce qui rend
 * la politique de fraîcheur, et l'heure à laquelle on lit les tarifs des
 * bornes, testables sans horloge truquée.
 */
@Injectable()
export class SearchFuelStationsQuery {
  constructor(
    private readonly readModel: FuelStationReadModel,
    private readonly favorites: FavoriteStationRepository,
    private readonly chargingStations: ChargingStationReadModel,
  ) {}

  async execute(
    owner: UserId,
    raw: RawStationSearch,
    now: Date = new Date(),
  ): Promise<FuelStationSearchResult> {
    const search = StationSearch.create(raw);
    if (search.isElectricity) return this.searchChargingStations(search, now);

    const [{ stations, truncated, brands, lastImportAt }, favorites] = await Promise.all([
      this.readModel.findNear(search),
      this.favorites.list(owner),
    ]);
    const favoriteIds = new Set(favorites.map((entry) => entry.stationId));

    return {
      stations: stations.map((station) => toView(station, now, favoriteIds)),
      chargingStations: [],
      truncated,
      brands,
      lastImportAt: lastImportAt?.toISOString() ?? null,
      staleAfterHours: STALE_AFTER_HOURS,
      priceAt: null,
    };
  }

  private async searchChargingStations(
    search: StationSearch,
    now: Date,
  ): Promise<FuelStationSearchResult> {
    const { chargingStations, truncated, brands, lastImportAt } =
      await this.chargingStations.findNear({ search, priceAt: now });
    return {
      stations: [],
      chargingStations: chargingStations.map((station) => ({
        ...station,
        updatedAt: station.updatedAt?.toISOString() ?? null,
      })),
      truncated,
      brands,
      lastImportAt: lastImportAt?.toISOString() ?? null,
      staleAfterHours: STALE_AFTER_HOURS,
      priceAt: now.toISOString(),
    };
  }
}

function toView(station: FuelStationRow, now: Date, favoriteIds: Set<string>): FuelStationView {
  return {
    ...station,
    fuels: station.fuels.map((fuel) => toFuelView(fuel, now)),
    isFavorite: favoriteIds.has(station.id),
  };
}

export function toFuelView(fuel: FuelPriceRow, now: Date): FuelPriceView {
  return {
    code: fuel.code,
    price: fuel.price,
    updatedAt: fuel.updatedAt?.toISOString() ?? null,
    available: fuel.available,
    shortageSince: fuel.shortageSince?.toISOString() ?? null,
    isStale: isStale(fuel.updatedAt, now),
  };
}
