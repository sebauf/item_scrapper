import { Document } from 'mongodb';
import { MAX_STATIONS, StationSearch } from '../domain/station-search';
import { nearChargingBrandsPipeline, nearChargingStationsPipeline } from './charging-station.stages';
import { toChargingStationRow } from './mongo-charging-station.read-model';

/**
 * Forme des pipelines, comme fuel-station.stages.spec.ts : leur exécution
 * demande un vrai serveur Mongo (vérifiée à la main sur la base IRVE réelle,
 * cf. description de la PR). On fige ce qui, faux, donnerait une carte vide
 * ou un mauvais ordre sans la moindre exception.
 */
describe('nearChargingStationsPipeline', () => {
  const paris = { lat: '48.8566', lng: '2.3522', fuel: 'electricite' };
  const sortOf = (stages: Document[]) => stages.filter((stage) => '$sort' in stage).at(-1);

  it('commence par $geoNear, longitude d’abord, sans filtre par défaut', () => {
    const [first] = nearChargingStationsPipeline(StationSearch.create({ ...paris, radiusKm: '3' }));

    expect(first.$geoNear).toMatchObject({
      near: { type: 'Point', coordinates: [2.3522, 48.8566] },
      key: 'location',
      maxDistance: 3000,
      query: {},
    });
  });

  it('filtre puissance et réseau pendant le parcours, donc avant le regroupement', () => {
    const [first] = nearChargingStationsPipeline(
      StationSearch.create({ ...paris, minPowerKw: '50', brand: 'Ionity' }),
    );

    expect(first.$geoNear.query).toEqual({ powerKw: { $gte: 50 }, brand: 'Ionity' });
  });

  it('regroupe les points par station puis par offre identique', () => {
    const groups = nearChargingStationsPipeline(StationSearch.create(paris)).filter(
      (stage) => '$group' in stage,
    );

    expect(groups).toHaveLength(2);
    expect(Object.keys(groups[0].$group._id)).toEqual([
      'station',
      'powerKw',
      'connectors',
      'free',
      'pricePerKwh',
      'priceSource',
      'fees',
      'tariffText',
      'tariffUrl',
    ]);
    expect(groups[1].$group._id).toBe('$_id.station');
    expect(groups[1].$group.minPricePerKwh).toEqual({ $min: '$_id.pricePerKwh' });
  });

  it('plafonne en stations, une de plus pour détecter la coupure', () => {
    expect(nearChargingStationsPipeline(StationSearch.create(paris)).at(-1)).toEqual({
      $limit: MAX_STATIONS + 1,
    });
  });

  it('au tri par distance, retrie après le regroupement qui perd l’ordre de $geoNear', () => {
    expect(sortOf(nearChargingStationsPipeline(StationSearch.create(paris)))).toEqual({
      $sort: { distanceMeters: 1, _id: 1 },
    });
  });

  it('au tri par prix, les stations sans prix passent après, la distance départage', () => {
    expect(
      sortOf(nearChargingStationsPipeline(StationSearch.create({ ...paris, sort: 'price' }))),
    ).toEqual({ $sort: { hasPrice: -1, minPricePerKwh: 1, distanceMeters: 1, _id: 1 } });
  });
});

describe('nearChargingBrandsPipeline', () => {
  it('compte les stations de chaque réseau, puissance appliquée, réseau non', () => {
    const [first, ...rest] = nearChargingBrandsPipeline(
      StationSearch.create({
        lat: '48.8566',
        lng: '2.3522',
        fuel: 'electricite',
        minPowerKw: '150',
        brand: 'Tesla',
      }),
    );

    expect(first.$geoNear.query).toEqual({ powerKw: { $gte: 150 } });
    expect(rest).toEqual([
      { $match: { brand: { $type: 'string' } } },
      { $group: { _id: { brand: '$brand', station: { $ifNull: ['$stationId', '$_id'] } } } },
      { $group: { _id: '$_id.brand', stationCount: { $sum: 1 } } },
    ]);
  });
});

describe('toChargingStationRow', () => {
  it('complète un agrégat incomplet par des valeurs neutres', () => {
    expect(
      toChargingStationRow({
        _id: 'FRX1',
        location: { type: 'Point', coordinates: [2.35, 48.85] },
        distanceMeters: 1234.4,
        pointCount: 1,
        offers: [
          {
            count: 1,
            powerKw: null,
            connectors: [],
            free: false,
            pricePerKwh: null,
            priceSource: null,
            fees: [],
            tariffText: null,
            tariffUrl: null,
          },
        ],
      }),
    ).toEqual({
      id: 'FRX1',
      name: null,
      brand: null,
      operator: null,
      address: '',
      latitude: 48.85,
      longitude: 2.35,
      distanceKm: 1.234,
      pointCount: 1,
      maxPowerKw: null,
      minPricePerKwh: null,
      updatedAt: null,
      offers: [expect.objectContaining({ count: 1, powerKw: null })],
    });
  });
});
