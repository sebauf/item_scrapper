import { Inject, Injectable } from '@nestjs/common';
import { Db } from 'mongodb';
import { MONGO_DB } from 'src/shared/infrastructure/mongo/mongo.tokens';
import {
  ChargeFeeRow,
  ChargeOfferRow,
  ChargingStationQuery,
  ChargingStationReadModel,
  ChargingStationRow,
  NearbyChargingStations,
} from '../application/ports/charging-station.read-model';
import { MAX_STATIONS } from '../domain/station-search';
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
  offers: StoredChargeOffer[];
}

/**
 * Une offre telle que la rend l'agrégation : un document écrit avant les
 * tarifs selon l'heure n'a ni fourchette, ni fin de frais, ni seuils.
 */
type StoredChargeOffer = Omit<ChargeOfferRow, 'fees' | 'pricePerKwhRange' | 'feesVaryByHour'> & {
  fees: (Pick<ChargeFeeRow, 'kind' | 'price'> & Partial<ChargeFeeRow>)[];
  pricePerKwhRange?: ChargeOfferRow['pricePerKwhRange'];
  feesVaryByHour?: boolean;
};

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
    offers: doc.offers.map(toChargeOfferRow),
  };
}

function toChargeOfferRow(offer: StoredChargeOffer): ChargeOfferRow {
  return {
    ...offer,
    pricePerKwhRange: offer.pricePerKwhRange ?? null,
    feesVaryByHour: offer.feesVaryByHour ?? false,
    fees: offer.fees.map((fee) => ({
      kind: fee.kind,
      price: fee.price,
      afterMinutes: fee.afterMinutes ?? null,
      untilMinutes: fee.untilMinutes ?? null,
      minBatteryPercent: fee.minBatteryPercent ?? null,
      minOccupancyPercent: fee.minOccupancyPercent ?? null,
    })),
  };
}

@Injectable()
export class MongoChargingStationReadModel extends ChargingStationReadModel {
  constructor(@Inject(MONGO_DB) private readonly db: Db) {
    super();
  }

  async findNear({ search, priceAt }: ChargingStationQuery): Promise<NearbyChargingStations> {
    const collection = this.db.collection('charging_stations');

    const [docs, brands, latest] = await Promise.all([
      collection.aggregate<ChargingStationAggregate>(nearChargingStationsPipeline(search, priceAt)).toArray(),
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
