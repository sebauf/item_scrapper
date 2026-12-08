import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatChargeFee,
  formatChargeOffer,
  formatChargingStation,
  formatFavoriteFuel,
  formatFavoriteStations,
  formatFuelPrice,
  formatFuelStationSearch,
} from './format-fuel.js';
import {
  aChargeFee,
  aChargeOffer,
  aChargingStation,
  aFavoriteStationDetailsList,
  aFuelPrice,
  aFuelStation,
  aFuelStationSearch,
} from './testing/fixtures.js';

describe('formatFuelPrice', () => {
  it('affiche le prix au millième, comme à la pompe, avec sa date de déclaration', () => {
    assert.equal(formatFuelPrice(aFuelPrice()), 'Gazole : 1.689 €/L (déclaré 2026-11-08 09:12)');
  });

  it("signale un prix ancien sans le cacher (il peut n'avoir pas changé)", () => {
    assert.match(formatFuelPrice(aFuelPrice({ isStale: true })), /1\.689 €\/L \(ANCIEN, déclaré/);
  });

  it('affiche une rupture et son début', () => {
    assert.equal(
      formatFuelPrice(
        aFuelPrice({ code: 'e10', price: null, available: false, shortageSince: '2026-11-07T17:00:00.000Z' }),
      ),
      'SP95-E10 : RUPTURE depuis 2026-11-07 18:00',
    );
  });
});

describe('formatFuelStationSearch', () => {
  const display = { radiusKm: 10, fuel: undefined, limit: 10 };

  it("garde l'identifiant officiel, seule clé de add_favorite_station", () => {
    const output = formatFuelStationSearch(aFuelStationSearch(), display);

    assert.match(output, /id: 69003001/);
    assert.match(output, /TotalEnergies — 12 avenue Félix Faure, 69003 Lyon — 1\.2 km/);
  });

  it("cite OpenStreetMap quand il affiche des enseignes (ODbL l'exige)", () => {
    const output = formatFuelStationSearch(aFuelStationSearch(), display);

    assert.match(output, /TotalEnergies \(1\).*OpenStreetMap \(ODbL\)/);
  });

  it("n'affiche que le carburant demandé quand un filtre est posé", () => {
    const output = formatFuelStationSearch(aFuelStationSearch(), { ...display, fuel: 'gazole' });

    assert.match(output, /Gazole : 1\.689/);
    assert.doesNotMatch(output, /SP95-E10/);
  });

  it('coupe à la limite demandée et le dit', () => {
    const stations = [aFuelStation({ id: '1' }), aFuelStation({ id: '2' }), aFuelStation({ id: '3' })];

    const output = formatFuelStationSearch(aFuelStationSearch({ stations }), { ...display, limit: 2 });

    assert.match(output, /3 station\(s\).*les 2 premières affichées/);
    assert.match(output, /id: 2/);
    assert.doesNotMatch(output, /id: 3/);
  });

  it('signale la coupure du backend (plafond de 200 stations)', () => {
    const output = formatFuelStationSearch(aFuelStationSearch({ truncated: true }), display);

    assert.match(output, /plus de 1 station/);
  });

  it('marque les stations déjà favorites', () => {
    const output = formatFuelStationSearch(
      aFuelStationSearch({ stations: [aFuelStation({ isFavorite: true })] }),
      display,
    );

    assert.match(output, /— FAVORITE/);
  });

  it('suggère quoi faire quand rien ne correspond', () => {
    const output = formatFuelStationSearch(aFuelStationSearch({ stations: [], brands: [] }), display);

    assert.match(output, /Aucune station ne correspond/);
  });
});

describe('formatFavoriteFuel', () => {
  const [favorite] = aFavoriteStationDetailsList().stations;
  const [gazole, e10] = favorite.station!.fuels;

  // « Avant <fin de l'horizon> » : le modèle prédit un événement dans les 24 h,
  // pas une heure d'événement — on ne lui fait pas dire plus.
  it("énonce le risque de rupture comme une probabilité avant la fin de l'horizon", () => {
    assert.match(
      formatFavoriteFuel(gazole),
      /risque de rupture avant 2026-11-09 14:30 : 62 % \(probable\)/,
    );
  });

  it('énonce la chance de retour pour un carburant en rupture', () => {
    assert.match(
      formatFavoriteFuel(e10),
      /RUPTURE depuis .* retour à la pompe avant 2026-11-09 14:30 : 71 % \(probable\)/,
    );
  });

  it("dit qu'il n'y a pas de prévision plutôt que de se taire", () => {
    assert.match(formatFavoriteFuel({ ...gazole, shortageOutlook: null }), /pas de prévision de rupture/);
    assert.match(formatFavoriteFuel({ ...e10, restockOutlook: null }), /pas de prévision de retour/);
  });
});

describe('formatFavoriteStations', () => {
  it('rend les stations, leurs coordonnées et les seuils des prévisions', () => {
    const output = formatFavoriteStations(aFavoriteStationDetailsList());

    assert.match(output, /2 station\(s\) favorite\(s\)/);
    assert.match(output, /position: 45\.75938, 4\.85491/);
    assert.match(output, /élevé ≥ 15 %, probable ≥ 50 %/);
    assert.match(output, /possible ≥ 20 %/);
  });

  it('garde une favorite sortie du flux, avec son id pour pouvoir la retirer', () => {
    const output = formatFavoriteStations(aFavoriteStationDetailsList());

    assert.match(output, /Station 75001002 — absente du flux officiel/);
    assert.match(output, /id: 75001002/);
  });

  it('explique comment ajouter une favorite quand il n’y en a aucune', () => {
    const output = formatFavoriteStations(aFavoriteStationDetailsList({ stations: [] }));

    assert.match(output, /find_fuel_stations.*add_favorite_station/s);
  });
});

describe('bornes de recharge', () => {
  const electricity = { radiusKm: 10, fuel: 'electricite' as const, limit: 10 };

  it('dit d’où vient le prix : déclaré, ou lu dans un texte libre et à vérifier', () => {
    assert.equal(formatChargeOffer(aChargeOffer()), '4 × 150 kW (Combo CCS) : 0.59 €/kWh TTC (déclaré par l’opérateur)');
    assert.equal(
      formatChargeOffer(aChargeOffer({ count: 2, powerKw: 22, connectors: ['type2', 'ef'], pricePerKwh: 0.349, priceSource: 'irve' })),
      '2 × 22 kW (Type 2, prise domestique) : 0.349 €/kWh TTC (lu dans le tarif publié, à vérifier)',
    );
    assert.match(formatChargeOffer(aChargeOffer({ pricePerKwh: null, priceSource: null })), /: tarif non communiqué$/);
    assert.match(formatChargeOffer(aChargeOffer({ pricePerKwh: 0, free: true })), /: gratuit$/);
  });

  it('donne les frais horaires à la minute, après le prix de l’énergie', () => {
    assert.equal(
      formatChargeFee(aChargeFee({ kind: 'parking', price: 6, afterMinutes: 45 })),
      '+ 0.1 €/min d’occupation après 45 min',
    );
    assert.equal(formatChargeFee(aChargeFee({ kind: 'flat', price: 1 })), '+ 1 € par recharge');
    assert.equal(
      formatChargeFee(aChargeFee({ kind: 'parking', price: 4, afterMinutes: 10, untilMinutes: 40 })),
      '+ 0.067 €/min d’occupation de 10 à 40 min',
    );
    assert.equal(
      formatChargeFee(
        aChargeFee({ kind: 'congestion', price: 30, afterMinutes: 5, minBatteryPercent: 80, minOccupancyPercent: 85 }),
      ),
      '+ 0.5 €/min si station saturée (≥ 85 %) et batterie ≥ 80 % après 5 min',
    );
    assert.match(
      formatChargeOffer(aChargeOffer({ fees: [aChargeFee({ kind: 'time', price: 3 })] })),
      /déclaré par l’opérateur\) \+ 0\.05 €\/min de charge$/,
    );
  });

  it('n’affiche pas d’identifiant, et le tarif publié une seule fois', () => {
    const shared = { tariffText: 'Voir appli', tariffUrl: 'https://op.example/tarifs', pricePerKwh: null, priceSource: null };
    const output = formatChargingStation(
      aChargingStation({ offers: [aChargeOffer(shared), aChargeOffer({ ...shared, powerKw: 22 })] }),
    );

    assert.doesNotMatch(output, /FRIONE1234/);
    assert.equal(output.match(/Voir appli/g)?.length, 1);
    assert.equal(output.match(/grille tarifaire/g)?.length, 1);
    assert.match(output, /données de l’aménageur du 2026-11-20/);
  });

  it('donne la fourchette d’un prix qui change selon l’heure', () => {
    assert.equal(
      formatChargeOffer(
        aChargeOffer({ pricePerKwh: 0.22, pricePerKwhRange: { min: 0.22, max: 0.53 }, feesVaryByHour: true }),
      ),
      '4 × 150 kW (Combo CCS) : 0.22 €/kWh TTC (déclaré par l’opérateur), de 0.22 à 0.53 €/kWh selon l’heure ' +
        '(frais variables selon l’heure)',
    );
  });

  it('dit à quelle heure de Paris les prix ont été lus', () => {
    const output = formatFuelStationSearch(
      aFuelStationSearch({ chargingStations: [aChargingStation()], priceAt: '2026-12-07T13:05:00.000Z' }),
      electricity,
    );

    assert.match(output, /Prix et frais à l’heure de la recherche : 2026-12-07 14:05 \(heure de Paris\)/);
  });

  it('rend les bornes, pas les stations-service, et cite la base IRVE', () => {
    const output = formatFuelStationSearch(
      aFuelStationSearch({ chargingStations: [aChargingStation()], brands: [{ brand: 'Ionity', stationCount: 1 }] }),
      { ...electricity, minPowerKw: 150 },
    );

    assert.match(output, /^1 station\(s\) de recharge dans un rayon de 10 km avec des bornes d’au moins 150 kW\./);
    assert.match(output, /- Ionity — 1 rue de la Borne 69003 Lyon — 2\.5 km — 4 point\(s\), jusqu’à 150 kW/);
    assert.match(output, /Réseaux dans la zone : Ionity \(1\) — source base IRVE/);
    assert.doesNotMatch(output, /TotalEnergies|OpenStreetMap/);
  });

  it('suggère quoi faire quand aucune borne ne correspond', () => {
    assert.match(formatFuelStationSearch(aFuelStationSearch(), electricity), /Aucune borne ne correspond\. .*minPowerKw/);
  });
});
