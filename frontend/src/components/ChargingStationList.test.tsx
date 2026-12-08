import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aChargeFee, aChargeOffer, aChargingStation } from '@/testing/fixtures';
import { ChargingStationList } from './ChargingStationList';

/**
 * Comme FuelStationList, la liste est la seule vue des bornes testable sans
 * navigateur. Ce qui doit s'y lire : les offres regroupées, leur prix et d'où
 * il vient, les frais à part, et le tarif publié quand le prix n'est pas
 * déclaré.
 */
const noTier = () => null;
const text = (s: string) => s.replace(/\s/g, ' ');

// Lundi 7 décembre 2026, 14 h 05 à Paris.
const PRICE_AT = '2026-12-07T13:05:00.000Z';

function renderList(
  stations = [aChargingStation()],
  filters: { brand?: string | null; minPowerKw?: number | null } = {},
) {
  const onSelect = vi.fn();
  render(
    <ChargingStationList
      stations={stations}
      priceAt={PRICE_AT}
      brand={filters.brand ?? null}
      minPowerKw={filters.minPowerKw ?? null}
      tierOf={noTier}
      selectedId={null}
      onSelect={onSelect}
    />,
  );
  return { onSelect };
}

const byText = (wanted: string) => (_: string, el: Element | null) =>
  text(el?.textContent ?? '') === wanted && Array.from(el?.children ?? []).every((child) => text(child.textContent ?? '') !== wanted);

describe('ChargingStationList', () => {
  it('affiche réseau, adresse, distance, points et puissance maximale', () => {
    renderList();

    expect(screen.getByText('Ionity')).toBeInTheDocument();
    expect(screen.getByText('1 rue de la Borne 69003 Lyon')).toBeInTheDocument();
    expect(screen.getByText(byText('2,5 km · 4 points de charge · jusqu’à 150 kW'))).toBeInTheDocument();
    expect(screen.getByText(/Opérateur IONITY GmbH/)).toBeInTheDocument();
  });

  it('liste les offres regroupées avec leur prix, « dès » le moins cher', () => {
    renderList([
      aChargingStation({
        pointCount: 16,
        minPricePerKwh: 0.39,
        offers: [
          aChargeOffer(),
          aChargeOffer({ count: 12, powerKw: 22, connectors: ['type2'], pricePerKwh: 0.39, priceSource: 'irve' }),
        ],
      }),
    ]);

    expect(screen.getByText('4 × 150 kW · Combo CCS')).toBeInTheDocument();
    expect(screen.getByText('12 × 22 kW · Type 2')).toBeInTheDocument();
    expect(screen.getByText(byText('dès 0,39 €/kWh'))).toBeInTheDocument();
    // Le prix lu dans un texte libre porte l'astérisque « à vérifier », le prix déclaré non.
    expect(screen.getByLabelText('prix lu dans un texte libre, à vérifier')).toBeInTheDocument();
    expect(screen.getByTitle(/QualiCharge/)).toHaveTextContent(/^0,59\s€\/kWh$/);
  });

  it('montre les frais à part, et le tarif publié hors du bouton de sélection', () => {
    renderList([
      aChargingStation({
        offers: [
          aChargeOffer({ fees: [aChargeFee({ kind: 'parking', price: 6, afterMinutes: 45 })] }),
          aChargeOffer({
            count: 2,
            powerKw: 22,
            pricePerKwh: null,
            priceSource: null,
            tariffText: '0,25 €/min après 2 h',
            tariffUrl: 'https://operateur.example/tarifs',
          }),
        ],
      }),
    ]);

    expect(screen.getByText(byText('+ 0,10 €/min d’occupation, après 45 min'))).toBeInTheDocument();
    expect(screen.getByText('Tarif non communiqué')).toBeInTheDocument();
    expect(screen.getByText(/0,25 €\/min après 2 h/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Grille tarifaire/ });
    expect(link).toHaveAttribute('href', 'https://operateur.example/tarifs');
    expect(within(screen.getByRole('button')).queryByRole('link')).toBeNull();
  });

  it('un prix qui change selon l’heure dit son heure et sa fourchette', () => {
    renderList([
      aChargingStation({
        brand: 'Tesla',
        minPricePerKwh: 0.53,
        offers: [
          aChargeOffer({
            pricePerKwh: 0.53,
            pricePerKwhRange: { min: 0.22, max: 0.53 },
            fees: [
              aChargeFee({
                kind: 'congestion',
                price: 30,
                afterMinutes: 5,
                minBatteryPercent: 80,
                minOccupancyPercent: 85,
              }),
            ],
            feesVaryByHour: true,
          }),
        ],
      }),
    ]);

    expect(screen.getByTitle(/QualiCharge/)).toHaveTextContent(/^0,53\s€\/kWh à 14 h$/);
    expect(screen.getByText(byText('à 14 h'))).toBeInTheDocument();
    expect(screen.getByText(byText('0,22–0,53 €/kWh selon l’heure'))).toBeInTheDocument();
    expect(
      screen.getByText(byText('+ 0,50 €/min si station saturée (≥ 85 %) et batterie ≥ 80 %, après 5 min')),
    ).toBeInTheDocument();
    expect(screen.getByText('Frais variables selon l’heure')).toBeInTheDocument();
  });

  it('un prix constant ne mentionne ni heure ni fourchette', () => {
    renderList();

    expect(screen.queryByText(/selon l’heure/)).toBeNull();
    expect(screen.queryByText(/à \d+ h/)).toBeNull();
  });

  it('n’affiche qu’une fois un tarif partagé par plusieurs offres', () => {
    const shared = { tariffText: 'Voir application', tariffUrl: 'https://op.example' };
    renderList([
      aChargingStation({
        offers: [aChargeOffer({ ...shared, priceSource: null, pricePerKwh: null }), aChargeOffer({ ...shared, count: 1, powerKw: 50, priceSource: null, pricePerKwh: null })],
        minPricePerKwh: null,
      }),
    ]);

    expect(screen.getAllByText(/Voir application/)).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: /Grille tarifaire/ })).toHaveLength(1);
  });

  it('n’a pas d’étoile de favori, mais un lien Google Maps', () => {
    renderList();

    expect(screen.queryByRole('button', { name: /favori/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Ouvrir Ionity dans Google Maps' })).toBeInTheDocument();
  });

  it('sélectionne la station au clic', async () => {
    const { onSelect } = renderList();

    await userEvent.click(screen.getByRole('button'));

    expect(onSelect).toHaveBeenCalledWith('FRIONE1234');
  });

  it('explique une liste vide par les filtres actifs', () => {
    renderList([], { brand: 'Tesla', minPowerKw: 150 });

    expect(screen.getByText(/Aucune borne Tesla d’au moins 150 kW dans cette zone/)).toBeInTheDocument();
    expect(screen.getByText(/Changez de filtre/)).toBeInTheDocument();
  });
});
