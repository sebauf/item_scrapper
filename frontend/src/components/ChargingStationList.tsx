import type { ChargeOffer, ChargingStation } from '@/lib/api';
import { formatDate, formatHour } from '@/lib/format';
import {
  FEES_VARY_LABEL,
  formatDistance,
  formatFee,
  formatPower,
  googleMapsUrl,
  offerPriceLabel,
  offerPriceRangeLabel,
  offerSummary,
  PRICE_SOURCE_LABELS,
  stationLabel,
  stationPriceLabel,
  type PriceTier,
} from '@/lib/fuel';

const TIER_CLASSES: Record<PriceTier, string> = {
  low: 'text-deal',
  mid: 'text-foreground',
  high: 'text-warn',
};

/** Valeurs distinctes non nulles, dans l'ordre d'apparition. */
function distinct(values: (string | null)[]): string[] {
  return [...new Set(values.filter((value): value is string => value !== null))];
}

/**
 * Offres d'une station (points identiques regroupés), avec leurs frais, puis
 * le tarif publié par l'aménageur. Partagé par la liste et la popup de la
 * carte.
 *
 * Le texte et le lien du tarif sont souvent les mêmes pour toutes les offres
 * d'une station : affichés une fois, sous les offres. Le texte n'existe que
 * quand le prix ne vient pas de QualiCharge (cf. pipeline/src/fuel/charging).
 *
 * `priceAt` : instant auquel le backend a lu les tarifs qui changent selon
 * l'heure — le prix affiché est celui de cette heure-là.
 */
export function ChargeOffers({ station, priceAt }: { station: ChargingStation; priceAt: string | null }) {
  const texts = distinct(station.offers.map((offer) => offer.tariffText));
  const urls = distinct(station.offers.map((offer) => offer.tariffUrl));

  return (
    <div className="space-y-1.5">
      <ul className="space-y-1">
        {station.offers.map((offer, index) => (
          <OfferLine key={index} offer={offer} priceAt={priceAt} />
        ))}
      </ul>
      {texts.map((text) => (
        <p key={text} className="text-[11px] italic text-muted break-words">
          « {text} »
        </p>
      ))}
      {urls.map((url) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block text-xs text-accent hover:underline"
        >
          Grille tarifaire de l’opérateur ↗
        </a>
      ))}
    </div>
  );
}

function OfferLine({ offer, priceAt }: { offer: ChargeOffer; priceAt: string | null }) {
  const range = offerPriceRangeLabel(offer);
  return (
    <li className="text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-foreground/80">{offerSummary(offer)}</span>
        <span
          className={`shrink-0 tabular-nums ${offer.pricePerKwh === null ? 'text-faint' : 'font-semibold text-foreground'}`}
          title={offer.priceSource ? PRICE_SOURCE_LABELS[offer.priceSource] : undefined}
        >
          {offerPriceLabel(offer, priceAt)}
          {offer.priceSource === 'irve' && (
            <span aria-label="prix lu dans un texte libre, à vérifier" className="text-faint">
              {' '}
              *
            </span>
          )}
        </span>
      </div>
      {range && <p className="text-right text-[11px] text-muted">{range}</p>}
      {offer.fees.map((fee, index) => (
        <p key={index} className="text-right text-[11px] text-muted">
          {formatFee(fee)}
        </p>
      ))}
      {offer.feesVaryByHour && <p className="text-right text-[11px] text-faint">{FEES_VARY_LABEL}</p>}
    </li>
  );
}

export interface ChargingStationListProps {
  stations: ChargingStation[];
  /** Instant de lecture des tarifs selon l'heure (réponse du backend). */
  priceAt: string | null;
  /** Réseau filtré, null = tous — sert seulement à expliquer une liste vide. */
  brand: string | null;
  minPowerKw: number | null;
  tierOf: (price: number) => PriceTier | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/**
 * Liste des stations de recharge. Pas d'étoile de favori : les favoris
 * alimentent les alertes de rupture, qui n'existent pas pour l'électricité.
 */
export function ChargingStationList({
  stations,
  priceAt,
  brand,
  minPowerKw,
  tierOf,
  selectedId,
  onSelect,
}: ChargingStationListProps) {
  if (stations.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-surface px-4 py-8 text-center text-sm text-muted">
        Aucune borne{brand ? ` ${brand}` : ''}
        {minPowerKw ? ` d’au moins ${formatPower(minPowerKw)}` : ''} dans cette zone.
        {brand || minPowerKw ? ' Changez de filtre, élargissez' : ' Élargissez'} le rayon ou déplacez la
        carte.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {stations.map((station) => {
        const active = station.id === selectedId;
        const label = stationLabel(station);
        const price = stationPriceLabel(station);
        const tier = station.minPricePerKwh === null ? null : tierOf(station.minPricePerKwh);
        const hourly = priceAt !== null && station.offers.some((offer) => offer.pricePerKwhRange !== null);
        const operator =
          station.operator !== null && station.operator !== station.brand ? station.operator : null;

        return (
          // Les liens (Google Maps, grille tarifaire) sont frères du bouton de
          // sélection, pas enfants : un lien dans un bouton est du HTML invalide.
          <li
            key={station.id}
            className={`relative rounded-2xl border transition-colors ${
              active ? 'border-accent bg-accent-soft' : 'border-border bg-surface'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelect(station.id)}
              aria-pressed={active}
              className="w-full text-left rounded-t-2xl pt-3 pb-2 pl-4 pr-14 hover:bg-surface-hover/60"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground truncate">
                    {label.title}
                    {label.detail && <span className="font-normal text-muted"> · {label.detail}</span>}
                  </p>
                  <p className="text-sm text-foreground/80 truncate">{station.address || 'Adresse inconnue'}</p>
                  <p className="text-xs text-muted">
                    {formatDistance(station.distanceKm)} · {station.pointCount} point
                    {station.pointCount > 1 ? 's' : ''} de charge
                    {station.maxPowerKw !== null && ` · jusqu’à ${formatPower(station.maxPowerKw)}`}
                  </p>
                </div>
                {price !== null && (
                  <div className="shrink-0 text-right">
                    <p
                      className={`text-base font-bold tabular-nums ${tier ? TIER_CLASSES[tier] : 'text-foreground'}`}
                    >
                      {price}
                    </p>
                    {hourly && <p className="text-[11px] text-muted">à {formatHour(priceAt)}</p>}
                  </div>
                )}
              </div>
            </button>
            <div className="px-4 pb-3 pr-14">
              <ChargeOffers station={station} priceAt={priceAt} />
              <p className="mt-1.5 text-[11px] text-faint">
                {operator && <>Opérateur {operator} · </>}
                {station.updatedAt ? `Données de l’aménageur du ${formatDate(station.updatedAt)}` : 'Date de mise à jour inconnue'}
              </p>
            </div>
            <a
              href={googleMapsUrl(station)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Ouvrir ${label.title} dans Google Maps`}
              title="Ouvrir dans Google Maps"
              className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
                <circle cx="12" cy="9.5" r="2.5" strokeWidth={2} />
              </svg>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
