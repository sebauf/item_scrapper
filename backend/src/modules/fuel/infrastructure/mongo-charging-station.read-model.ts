import { Inject, Injectable } from '@nestjs/common';
import { Db } from 'mongodb';
import { MONGO_DB } from 'src/shared/infrastructure/mongo/mongo.tokens';
import {
  ChargeOfferRow,
  ChargingStationReadModel,
  ChargingStationRow,
  NearbyChargingStations,
} from '../application/ports/charging-station.read-model';
import { MAX_STATIONS, StationSearch } from '../domain/station-search';
import { nearChargingBrandsPipeline, nearChargingStationsPipeline } from './charging-station.stages';
import { sortBrands } from './mongo-fuel-station.read-model';

/**
 * Une station telle que la rend `nearChargingStationsPipeline` — la collection,
 * elle, tient un document par point de charge (pipeline/src/fuel/charging/irve.py).
 */
export interface ChargingStationAggregate {
  _id: string;
  location: { type: 'Point'; coordinates: [number, number] };
  name?: string | null;
  brand?: string | null;
  operator?: string | null;
  address?: string | null;
  distanceMeters: number;
  pointCount: number;
  maxPowerKw?: number | null;
  minPricePerKwh?: number | null;
  updatedAt?: Date | null;
  offers: ChargeOfferRow[];
}

export function toChargingStationRow(doc: ChargingStationAggregate): ChargingStationRow {
  const [longitude, latitude] = doc.location.coordinates;
  return {
    id: doc._id,
    name: doc.name ?? null,
    brand: doc.brand ?? null,
    operator: doc.operator ?? null,
    address: doc.address ?? '',
    latitude,
    longitude,
    distanceKm: Math.round(doc.distanceMeters) / 1000,
    pointCount: doc.pointCount,
    maxPowerKw: doc.maxPowerKw ?? null,
    minPricePerKwh: doc.minPricePerKwh ?? null,
    updatedAt: doc.updatedAt ?? null,
    offers: doc.offers.map((offer) => ({
      ...offer,
      fees: offer.fees.map((fee) => ({ ...fee, afterMinutes: fee.afterMinutes ?? null })),
    })),
  };
}

@Injectable()
export class MongoChargingStationReadModel extends ChargingStationReadModel {
  constructor(@Inject(MONGO_DB) private readonly db: Db) {
    super();
  }

  async findNear(search: StationSearch): Promise<NearbyChargingStations> {
    const collection = this.db.collection('charging_stations');

    const [docs, brands, latest] = await Promise.all([
      collection.aggregate<ChargingStationAggregate>(nearChargingStationsPipeline(search)).toArray(),
      collection
        .aggregate<{ _id: string; stationCount: number }>(nearChargingBrandsPipeline(search))
        .toArray(),
      collection.findOne<{ importedAt?: Date }>(
        {},
        { sort: { importedAt: -1 }, projection: { importedAt: 1 } },
      ),
    ]);

    return {
      chargingStations: docs.slice(0, MAX_STATIONS).map(toChargingStationRow),
      truncated: docs.length > MAX_STATIONS,
      brands: sortBrands(brands.map(({ _id, stationCount }) => ({ brand: _id, stationCount }))),
      lastImportAt: latest?.importedAt ?? null,
    };
  }
}
