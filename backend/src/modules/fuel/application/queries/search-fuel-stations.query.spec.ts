import { UserId } from 'src/shared/domain/user-id';
import { InvalidStationSearch } from '../../domain/fuel.errors';
import { STALE_AFTER_HOURS } from '../../domain/freshness-policy';
import {
  aChargingStation,
  aFuelPrice,
  aFuelStation,
  FakeChargingStationReadModel,
  FakeFuelStationReadModel,
} from '../../testing/fakes';
import { InMemoryFavoriteStationRepository } from '../../testing/in-memory-favorite-station.repository';
import { SearchFuelStationsQuery } from './search-fuel-stations.query';

const alice = UserId.create('alice@example.com');

describe('SearchFuelStationsQuery', () => {
  const now = new Date('2026-10-26T12:00:00.000Z');
  const lyon = { lat: '45.7578', lng: '4.8320' };

  it('transmet une recherche validée au read model', async () => {
    const readModel = new FakeFuelStationReadModel();

    await new SearchFuelStationsQuery(readModel, new InMemoryFavoriteStationRepository(), new FakeChargingStationReadModel()).execute(alice, { ...lyon, fuel: 'e10' }, now);

    expect(readModel.calls[0]).toMatchObject({ latitude: 45.7578, fuel: 'e10', sort: 'distance' });
  });

  it('refuse une recherche invalide sans appeler le read model', async () => {
    const readModel = new FakeFuelStationReadModel();

    await expect(new SearchFuelStationsQuery(readModel, new InMemoryFavoriteStationRepository(), new FakeChargingStationReadModel()).execute(alice, { lat: '45' }, now)).rejects.toThrow(
      InvalidStationSearch,
    );
    expect(readModel.calls).toHaveLength(0);
  });

  it('juge la fraîcheur de chaque prix et sérialise les dates', async () => {
    const readModel = new FakeFuelStationReadModel({
      stations: [
        aFuelStation({
          fuels: [
            aFuelPrice({ code: 'gazole', updatedAt: new Date('2026-10-26T07:42:00.000Z') }),
            aFuelPrice({ code: 'e85', updatedAt: new Date('2026-10-20T07:00:00.000Z') }),
            aFuelPrice({
              code: 'gplc',
              price: null,
              updatedAt: null,
              available: false,
              shortageSince: new Date('2026-10-24T09:00:00.000Z'),
            }),
          ],
        }),
      ],
      truncated: true,
      brands: [],
      lastImportAt: new Date('2026-10-26T10:00:00.000Z'),
    });

    const result = await new SearchFuelStationsQuery(readModel, new InMemoryFavoriteStationRepository(), new FakeChargingStationReadModel()).execute(alice, lyon, now);

    expect(result.truncated).toBe(true);
    expect(result.lastImportAt).toBe('2026-10-26T10:00:00.000Z');
    expect(result.staleAfterHours).toBe(STALE_AFTER_HOURS);
    expect(result.stations[0].fuels).toEqual([
      {
        code: 'gazole',
        price: 1.689,
        updatedAt: '2026-10-26T07:42:00.000Z',
        available: true,
        shortageSince: null,
        isStale: false,
      },
      expect.objectContaining({ code: 'e85', isStale: true }),
      {
        code: 'gplc',
        price: null,
        updatedAt: null,
        available: false,
        shortageSince: '2026-10-24T09:00:00.000Z',
        isStale: true,
      },
    ]);
  });

  it('une base vide donne une liste vide, pas une erreur', async () => {
    const result = await new SearchFuelStationsQuery(new FakeFuelStationReadModel(), new InMemoryFavoriteStationRepository(), new FakeChargingStationReadModel()).execute(alice, lyon,
      now,
    );

    expect(result).toMatchObject({ stations: [], truncated: false, lastImportAt: null });
  });

  it('transmet l’enseigne demandée et renvoie les enseignes de la zone', async () => {
    const brands = [
      { brand: 'Esso', stationCount: 2 },
      { brand: 'TotalEnergies', stationCount: 5 },
    ];
    const readModel = new FakeFuelStationReadModel({
      stations: [],
      truncated: false,
      brands,
      lastImportAt: null,
    });

    const result = await new SearchFuelStationsQuery(readModel, new InMemoryFavoriteStationRepository(), new FakeChargingStationReadModel()).execute(alice, { ...lyon, brand: 'TotalEnergies' },
      now,
    );

    expect(readModel.calls[0].brand).toBe('TotalEnergies');
    expect(result.brands).toEqual(brands);
  });

  it('marque les stations favorites', async () => {
    const readModel = new FakeFuelStationReadModel({
      stations: [aFuelStation({ id: '1' }), aFuelStation({ id: '2' })],
      truncated: false,
      brands: [],
      lastImportAt: null,
    });
    const favorites = new InMemoryFavoriteStationRepository({ '2': new Date() });

    const result = await new SearchFuelStationsQuery(readModel, favorites, new FakeChargingStationReadModel()).execute(alice, lyon, now);

    expect(result.stations.map((s) => [s.id, s.isFavorite])).toEqual([
      ['1', false],
      ['2', true],
    ]);
  });

  describe('électricité', () => {
    it('cherche les bornes de recharge, pas les stations-service', async () => {
      const stations = new FakeFuelStationReadModel();
      const chargingStations = new FakeChargingStationReadModel({
        chargingStations: [aChargingStation()],
        truncated: true,
        brands: [{ brand: 'Tesla', stationCount: 12 }],
        lastImportAt: new Date('2026-12-08T05:14:00.000Z'),
      });

      const result = await new SearchFuelStationsQuery(
        stations,
        new InMemoryFavoriteStationRepository(),
        chargingStations,
      ).execute(alice, { ...lyon, fuel: 'electricite', minPowerKw: '150', sort: 'price' }, now);

      expect(stations.calls).toHaveLength(0);
      expect(chargingStations.calls[0]).toMatchObject({ fuel: 'electricite', minPowerKw: 150, sort: 'price' });
      expect(result).toMatchObject({
        stations: [],
        truncated: true,
        brands: [{ brand: 'Tesla', stationCount: 12 }],
        lastImportAt: '2026-12-08T05:14:00.000Z',
      });
      expect(result.chargingStations).toEqual([
        { ...aChargingStation(), updatedAt: '2026-11-06T00:00:00.000Z' },
      ]);
    });

    it('lit les tarifs selon l’heure à l’instant de la requête, et le dit', async () => {
      const chargingStations = new FakeChargingStationReadModel();

      const result = await new SearchFuelStationsQuery(
        new FakeFuelStationReadModel(),
        new InMemoryFavoriteStationRepository(),
        chargingStations,
      ).execute(alice, { ...lyon, fuel: 'electricite' }, now);

      expect(chargingStations.priceAts).toEqual([now]);
      expect(result.priceAt).toBe('2026-10-26T12:00:00.000Z');
    });

    it('une recherche de carburant ne lit pas les bornes', async () => {
      const chargingStations = new FakeChargingStationReadModel();

      const result = await new SearchFuelStationsQuery(
        new FakeFuelStationReadModel(),
        new InMemoryFavoriteStationRepository(),
        chargingStations,
      ).execute(alice, { ...lyon, fuel: 'gazole' }, now);

      expect(chargingStations.calls).toHaveLength(0);
      expect(result.chargingStations).toEqual([]);
      expect(result.priceAt).toBeNull();
    });
  });
});

