import { Document } from 'mongodb';
import { MAX_STATIONS, StationSearch } from '../domain/station-search';
import {
  currentTariffStage,
  nearChargingBrandsPipeline,
  nearChargingStationsPipeline,
} from './charging-station.stages';
import { toChargingStationRow } from './mongo-charging-station.read-model';

/**
 * Forme des pipelines, comme fuel-station.stages.spec.ts : leur exécution
 * demande un vrai serveur Mongo (vérifiée à la main sur la base IRVE réelle,
 * cf. description de la PR). On fige ce qui, faux, donnerait une carte vide
 * ou un mauvais ordre sans la moindre exception.
 */
describe('nearChargingStationsPipeline', () => {
  const paris = { lat: '48.8566', lng: '2.3522', fuel: 'electricite' };
  // Lundi 7 décembre 2026, 14 h 30 à Paris : case 14 de la grille.
  const NOW = new Date('2026-12-07T13:30:00.000Z');
  const sortOf = (stages: Document[]) => stages.filter((stage) => '$sort' in stage).at(-1);

  it('commence par $geoNear, longitude d’abord, sans filtre par défaut', () => {
    const [first] = nearChargingStationsPipeline(
      StationSearch.create({ ...paris, radiusKm: '3' }),
      NOW,
    );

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
      NOW,
    );

    expect(first.$geoNear.query).toEqual({ powerKw: { $gte: 50 }, brand: 'Ionity' });
  });

  it('lit le tarif de l’heure de la recherche, à Paris, avant de regrouper', () => {
    const stages = nearChargingStationsPipeline(StationSearch.create(paris), NOW);

    expect(stages[1]).toEqual(currentTariffStage(14));
    const offerKey = stages[2].$group._id;
    expect(offerKey.pricePerKwh).toEqual({
      $ifNull: ['$currentTariff.pricePerKwh', '$pricePerKwh', null],
    });
    expect(offerKey.fees).toEqual({ $ifNull: ['$currentTariff.fees', '$fees', []] });
  });

  it('prend la période de la case, ou rien pour un tarif sans grille', () => {
    expect(currentTariffStage(14)).toEqual({
      $addFields: {
        currentTariff: {
          $cond: [
            { $isArray: '$tariffHours' },
            { $arrayElemAt: ['$tariffPeriods', { $arrayElemAt: ['$tariffHours', 14] }] },
            null,
          ],
        },
      },
    });
  });

  it('regroupe les points par station puis par offre identique', () => {
    const groups = nearChargingStationsPipeline(StationSearch.create(paris), NOW).filter(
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
      'pricePerKwhRange',
      'fees',
      'feesVaryByHour',
      'tariffText',
      'tariffUrl',
    ]);
    expect(groups[1].$group._id).toBe('$_id.station');
    expect(groups[1].$group.minPricePerKwh).toEqual({ $min: '$_id.pricePerKwh' });
  });

  it('plafonne en stations, une de plus pour détecter la coupure', () => {
    expect(nearChargingStationsPipeline(StationSearch.create(paris), NOW).at(-1)).toEqual({
      $limit: MAX_STATIONS + 1,
    });
  });

  it('au tri par distance, retrie après le regroupement qui perd l’ordre de $geoNear', () => {
    expect(sortOf(nearChargingStationsPipeline(StationSearch.create(paris), NOW))).toEqual({
      $sort: { distanceMeters: 1, _id: 1 },
    });
  });

  it('au tri par prix, les stations sans prix passent après, la distance départage', () => {
    expect(
      sortOf(nearChargingStationsPipeline(StationSearch.create({ ...paris, sort: 'price' }), NOW)),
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
  it('complète un agrégat incomplet (document écrit avant les tarifs selon l’heure)', () => {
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
            fees: [{ kind: 'parking', price: 6, afterMinutes: 45 }],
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
      offers: [
        expect.objectContaining({
          count: 1,
          powerKw: null,
          pricePerKwhRange: null,
          feesVaryByHour: false,
          fees: [
            {
              kind: 'parking',
              price: 6,
              afterMinutes: 45,
              untilMinutes: null,
              minBatteryPercent: null,
              minOccupancyPercent: null,
            },
          ],
        }),
      ],
    });
  });
});
