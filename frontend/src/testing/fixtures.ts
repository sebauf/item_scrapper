import type {
  ChargeFee,
  ChargeOffer,
  ChargingStation,
  FavoriteFuel,
  FavoriteStationDetails,
  FavoriteStationInfo,
  FuelPrice,
  FuelStation,
  ProductSummary,
  Profile,
} from '@/lib/api';

/**
 * Produit de référence pour les tests de rendu.
 *
 * Tous les champs de scoring valent `null` par défaut, comme pour un produit
 * pas encore assez relevé : c'est le cas le plus fréquent en base, et celui qui
 * casse l'affichage si un composant oublie de les tester avec `!== null`.
 */
export function aProduct(overrides: Partial<ProductSummary> = {}): ProductSummary {
  return {
    id: 'aHR0cHM6Ly93d3cuYW1hem9uLmZyL2RwL0IwVEVTVDAwMDE',
    url: 'https://www.amazon.fr/dp/B0TEST0001',
    keyword: 'lessive',
    shop: 'amazon',
    title: 'Lessive liquide 3L',
    images: ['https://img.example/a.jpg'],
    price: { amount: 12.99, currency: 'EUR' },
    crossedOutPrice: null,
    unitPrice: null,
    deliveryDate: null,
    scrapedAt: '2026-08-08T06:00:00.000Z',
    dealScore: null,
    predictedPrice: null,
    trendDirection: null,
    isDeal: false,
    ...overrides,
  };
}

/** Prix de carburant disponible et frais par défaut. */
export function aFuelPrice(overrides: Partial<FuelPrice> = {}): FuelPrice {
  return {
    code: 'gazole',
    price: 1.689,
    updatedAt: '2026-10-26T07:42:00.000Z',
    available: true,
    shortageSince: null,
    isStale: false,
    ...overrides,
  };
}

export function aFuelStation(overrides: Partial<FuelStation> = {}): FuelStation {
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
    isFavorite: false,
    ...overrides,
  };
}

/** Offre de recharge : 4 points CCS de 150 kW à 0,59 €/kWh déclarés sur QualiCharge. */
export function aChargeOffer(overrides: Partial<ChargeOffer> = {}): ChargeOffer {
  return {
    count: 4,
    powerKw: 150,
    connectors: ['ccs'],
    free: false,
    pricePerKwh: 0.59,
    priceSource: 'qualicharge',
    pricePerKwhRange: null,
    fees: [],
    feesVaryByHour: false,
    tariffText: null,
    tariffUrl: null,
    ...overrides,
  };
}

/** Frais de recharge, champs facultatifs à null. */
export function aChargeFee(overrides: Partial<ChargeFee> & Pick<ChargeFee, 'kind' | 'price'>): ChargeFee {
  return { afterMinutes: null, untilMinutes: null, minBatteryPercent: null, minOccupancyPercent: null, ...overrides };
}

export function aChargingStation(overrides: Partial<ChargingStation> = {}): ChargingStation {
  return {
    id: 'FRIONE1234',
    name: 'Ionity Aire de Lyon',
    brand: 'Ionity',
    operator: 'IONITY GmbH',
    address: '1 rue de la Borne 69003 Lyon',
    latitude: 45.76,
    longitude: 4.85,
    distanceKm: 2.5,
    pointCount: 4,
    maxPowerKw: 150,
    minPricePerKwh: 0.59,
    updatedAt: '2026-11-20T00:00:00.000Z',
    offers: [aChargeOffer()],
    ...overrides,
  };
}

/** Carburant d'une station favorite, sans prévision par défaut. */
export function aFavoriteFuel(overrides: Partial<FavoriteFuel> = {}): FavoriteFuel {
  return { ...aFuelPrice(), shortageOutlook: null, restockOutlook: null, ...overrides };
}

export function aFavoriteStation(
  overrides: Partial<Omit<FavoriteStationDetails, 'station'>> & {
    station?: Partial<FavoriteStationInfo> | null;
  } = {},
): FavoriteStationDetails {
  const { station, ...rest } = overrides;
  return {
    id: '69003001',
    addedAt: '2026-10-20T10:00:00.000Z',
    station:
      station === null
        ? null
        : {
            brand: 'TotalEnergies',
            name: 'TotalEnergies Lyon Félix Faure',
            address: '12 avenue Félix Faure',
            city: 'Lyon',
            postcode: '69003',
            roadType: 'R',
            latitude: 45.75938,
            longitude: 4.85491,
            fuels: [aFavoriteFuel()],
            ...station,
          },
    ...rest,
  };
}

/** Profil sans rien de renseigné : alertes inactives, tout manque. */
export function aProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    email: 'alice@example.com',
    phone: null,
    alertFuels: [],
    favoriteStationCount: 0,
    fuelAlerts: { active: false, missing: ['phone', 'fuels', 'stations'] },
    ...overrides,
  };
}
