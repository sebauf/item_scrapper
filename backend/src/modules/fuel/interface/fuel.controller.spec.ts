import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { authAs, closeApp, createTestApp, jsonOf } from 'src/testing/http';
import { FuelStationReadModel, NearbyStations } from '../application/ports/fuel-station.read-model';
import { SearchFuelStationsQuery } from '../application/queries/search-fuel-stations.query';
import {
  ChargingStationReadModel,
  NearbyChargingStations,
} from '../application/ports/charging-station.read-model';
import { FavoriteStationRepository } from '../domain/favorite-station.repository';
import { InMemoryFavoriteStationRepository } from '../testing/in-memory-favorite-station.repository';
import {
  aChargingStation,
  aFuelStation,
  EMPTY_CHARGING_STATIONS,
  EMPTY_NEARBY,
  FakeChargingStationReadModel,
  FakeFuelStationReadModel,
} from '../testing/fakes';
import { FuelStationController } from './fuel.controller';
import { FuelStationSearchResponse } from './dto/fuel-station.response';

describe('Fuel — API', () => {
  let app: NestFastifyApplication;
  let readModel: FakeFuelStationReadModel;
  let chargingStations: FakeChargingStationReadModel;

  async function start(
    result: NearbyStations = EMPTY_NEARBY,
    charging: NearbyChargingStations = EMPTY_CHARGING_STATIONS,
  ) {
    readModel = new FakeFuelStationReadModel(result);
    chargingStations = new FakeChargingStationReadModel(charging);
    app = await createTestApp({
      controllers: [FuelStationController],
      providers: [
        SearchFuelStationsQuery,
        { provide: FuelStationReadModel, useValue: readModel },
        { provide: FavoriteStationRepository, useValue: new InMemoryFavoriteStationRepository() },
        { provide: ChargingStationReadModel, useValue: chargingStations },
      ],
    });
  }

  afterEach(() => closeApp(app));

  it('GET /api/v1/fuel-stations renvoie les stations et leurs carburants', async () => {
    await start({
      stations: [aFuelStation()],
      truncated: false,
      brands: [{ brand: 'TotalEnergies', stationCount: 1 }],
      lastImportAt: new Date('2026-10-26T10:00:00.000Z'),
    });

    const response = await app.inject({
      headers: authAs(),
      method: 'GET',
      url: '/api/v1/fuel-stations?lat=45.7578&lng=4.832&fuel=gazole&sort=price&radiusKm=5&brand=TotalEnergies',
    });

    expect(response.statusCode).toBe(200);
    const body = jsonOf<FuelStationSearchResponse>(response);
    expect(body.lastImportAt).toBe('2026-10-26T10:00:00.000Z');
    expect(body.stations[0]).toMatchObject({
      id: '69003001',
      brand: 'TotalEnergies',
      name: 'TotalEnergies Lyon Félix Faure',
      latitude: 45.75938,
      longitude: 4.85491,
      distanceKm: 1.234,
      fuels: [{ code: 'gazole', price: 1.689, available: true }],
      isFavorite: false,
    });
    expect(typeof body.stations[0].fuels[0].isStale).toBe('boolean');
    expect(body.brands).toEqual([{ brand: 'TotalEnergies', stationCount: 1 }]);
    expect(readModel.calls[0]).toMatchObject({
      fuel: 'gazole',
      sort: 'price',
      radiusKm: 5,
      brand: 'TotalEnergies',
    });
  });

  it('400 sans position', async () => {
    await start();

    const response = await app.inject({ headers: authAs(), method: 'GET', url: '/api/v1/fuel-stations' });

    expect(response.statusCode).toBe(400);
    expect(jsonOf<{ code: string }>(response).code).toBe('INVALID_STATION_SEARCH');
  });

  it('400 sur un paramètre inconnu', async () => {
    await start();

    const response = await app.inject({
      headers: authAs(),
      method: 'GET',
      url: '/api/v1/fuel-stations?lat=45&lng=4&carburant=e10',
    });

    expect(response.statusCode).toBe(400);
    expect(readModel.calls).toHaveLength(0);
  });

  it('GET /api/v1/fuel-stations?fuel=electricite renvoie les bornes et leurs offres', async () => {
    await start(EMPTY_NEARBY, {
      chargingStations: [aChargingStation()],
      truncated: false,
      brands: [{ brand: 'Tesla', stationCount: 1 }],
      lastImportAt: new Date('2026-12-08T05:14:00.000Z'),
    });

    const response = await app.inject({
      headers: authAs(),
      method: 'GET',
      url: '/api/v1/fuel-stations?lat=48.85&lng=2.78&fuel=electricite&minPowerKw=150&sort=price',
    });

    expect(response.statusCode).toBe(200);
    const body = jsonOf<FuelStationSearchResponse>(response);
    expect(body.stations).toEqual([]);
    expect(body.chargingStations[0]).toEqual({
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
      updatedAt: '2026-11-06T00:00:00.000Z',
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
            {
              kind: 'congestion',
              price: 30,
              afterMinutes: 5,
              untilMinutes: null,
              minBatteryPercent: 80,
              minOccupancyPercent: 85,
            },
          ],
          feesVaryByHour: false,
          tariffText: null,
          tariffUrl: null,
        },
        expect.objectContaining({ count: 2, powerKw: 22, priceSource: 'irve' }),
      ],
    });
    expect(Date.parse(body.priceAt ?? '')).toBe(chargingStations.priceAts[0].getTime());
    expect(chargingStations.calls[0]).toMatchObject({ minPowerKw: 150, sort: 'price' });
    expect(readModel.calls).toHaveLength(0);
  });

  it('refuse une puissance minimale pour un carburant liquide (400)', async () => {
    await start();

    const response = await app.inject({
      headers: authAs(),
      method: 'GET',
      url: '/api/v1/fuel-stations?lat=48.85&lng=2.78&fuel=gazole&minPowerKw=50',
    });

    expect(response.statusCode).toBe(400);
    expect(chargingStations.calls).toHaveLength(0);
  });
});

