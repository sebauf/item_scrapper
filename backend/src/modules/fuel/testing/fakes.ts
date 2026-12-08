import {
  ChargeFeeRow,
  ChargingStationQuery,
  ChargingStationReadModel,
  ChargingStationRow,
  NearbyChargingStations,
} from '../application/ports/charging-station.read-model';
import {
  FuelPriceRow,
  FuelStationReadModel,
  FuelStationRow,
  NearbyStations,
  StationRow,
} from '../application/ports/fuel-station.read-model';
import {
  RestockForecastReadModel,
  RestockForecastRow,
} from '../application/ports/restock-forecast.read-model';
import {
  ShortageForecastReadModel,
  ShortageForecastRow,
} from '../application/ports/shortage-forecast.read-model';
import { StationSearch } from '../domain/station-search';

/**
 * Doubles du contexte Fuel. Le vrai read model est une agrégation `$geoNear`
 * qui exige un serveur Mongo ; tout le reste — validation de la recherche,
 * politique de fraîcheur, contrat HTTP — se teste avec ce double.
 */
export function aFuelPrice(overrides: Partial<FuelPriceRow> = {}): FuelPriceRow {
  return {
    code: 'gazole',
    price: 1.689,
    updatedAt: new Date('2026-10-26T07:42:00.000Z'),
    available: true,
    shortageSince: null,
    ...overrides,
  };
}

export function aFuelStation(overrides: Partial<FuelStationRow> = {}): FuelStationRow {
  return {
    id: '69003001',
    brand: 'TotalEnergies',
    name: 'TotalEnergies Lyon Félix Faure',
    address: '12 avenue Félix Faure',
    city: 'Lyon',
    postcode: '69003',
    roadType: 'R',
    latitude: 45.75938,
    longitude: 4.85491,
    distanceKm: 1.234,
    fuels: [aFuelPrice()],
    ...overrides,
  };
}

export const EMPTY_NEARBY: NearbyStations = {
  stations: [],
  truncated: false,
  brands: [],
  lastImportAt: null,
};

export class FakeFuelStationReadModel extends FuelStationReadModel {
  readonly calls: StationSearch[] = [];

  constructor(private readonly result: NearbyStations = EMPTY_NEARBY) {
    super();
  }

  findNear(search: StationSearch): Promise<NearbyStations> {
    this.calls.push(search);
    return Promise.resolve(this.result);
  }

  /** Une station existe si le résultat préparé la contient. */
  exists(stationId: string): Promise<boolean> {
    return Promise.resolve(this.result.stations.some((station) => station.id === stationId));
  }

  findByIds(stationIds: string[]): Promise<StationRow[]> {
    return Promise.resolve(
      this.result.stations
        .filter((station) => stationIds.includes(station.id))
        .map(({ distanceKm: _distance, ...station }) => station),
    );
  }
}

export class FakeShortageForecastReadModel extends ShortageForecastReadModel {
  constructor(private readonly rows: ShortageForecastRow[] = []) {
    super();
  }

  findForStations(stationIds: string[]): Promise<ShortageForecastRow[]> {
    return Promise.resolve(this.rows.filter((row) => stationIds.includes(row.stationId)));
  }
}

export class FakeRestockForecastReadModel extends RestockForecastReadModel {
  constructor(private readonly rows: RestockForecastRow[] = []) {
    super();
  }

  findForStations(stationIds: string[]): Promise<RestockForecastRow[]> {
    return Promise.resolve(this.rows.filter((row) => stationIds.includes(row.stationId)));
  }
}

/**
 * Un Superchargeur : 24 points de 250 kW au tarif QualiCharge, qui change
 * selon l'heure (frais de congestion compris), plus 2 points de 22 kW au prix
 * lu dans le texte IRVE.
 */
export function aChargingStation(overrides: Partial<ChargingStationRow> = {}): ChargingStationRow {
  return {
    id: 'FRTSLP29532',
    name: 'Bailly-Romainvilliers, France',
    brand: 'Tesla',
    operator: 'Tesla',
    address: 'Avenue Johannes Gutenberg',
    latitude: 48.83665,
    longitude: 2.80001,
    distanceKm: 2.5,
    pointCount: 26,
    maxPowerKw: 250,
    minPricePerKwh: 0.39,
    updatedAt: new Date('2026-11-06T00:00:00.000Z'),
    offers: [
      {
        count: 24,
        powerKw: 250,
        connectors: ['ccs'],
        free: false,
        pricePerKwh: 0.52,
        priceSource: 'qualicharge',
        pricePerKwhRange: { min: 0.22, max: 0.52 },
        fees: [
          aChargeFee({
            kind: 'congestion',
            price: 30,
            afterMinutes: 5,
            minBatteryPercent: 80,
            minOccupancyPercent: 85,
          }),
        ],
        feesVaryByHour: false,
        tariffText: null,
        tariffUrl: null,
      },
      {
        count: 2,
        powerKw: 22,
        connectors: ['type2'],
        free: false,
        pricePerKwh: 0.39,
        priceSource: 'irve',
        pricePerKwhRange: null,
        fees: [],
        feesVaryByHour: false,
        tariffText: '0,39€ / kWh',
        tariffUrl: null,
      },
    ],
    ...overrides,
  };
}

export const EMPTY_CHARGING_STATIONS: NearbyChargingStations = {
  chargingStations: [],
  truncated: false,
  brands: [],
  lastImportAt: null,
};

export class FakeChargingStationReadModel extends ChargingStationReadModel {
  readonly calls: StationSearch[] = [];
  readonly priceAts: Date[] = [];

  constructor(private readonly result: NearbyChargingStations = EMPTY_CHARGING_STATIONS) {
    super();
  }

  findNear({ search, priceAt }: ChargingStationQuery): Promise<NearbyChargingStations> {
    this.calls.push(search);
    this.priceAts.push(priceAt);
    return Promise.resolve(this.result);
  }
}

/** Un frais tel que l'import l'écrit, champs facultatifs à null. */
export function aChargeFee(overrides: Partial<ChargeFeeRow> & Pick<ChargeFeeRow, 'kind' | 'price'>): ChargeFeeRow {
  return {
    afterMinutes: null,
    untilMinutes: null,
    minBatteryPercent: null,
    minOccupancyPercent: null,
    ...overrides,
  };
}
