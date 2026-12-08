import { ApiProperty } from '@nestjs/swagger';
import {
  CHARGE_FEE_KINDS,
  CONNECTOR_TYPES,
  PRICE_SOURCES,
} from '../../application/ports/charging-station.read-model';
import { FUEL_TYPES } from '../../domain/fuel-type';

/**
 * Contrats de sortie du contexte Fuel — classes pour que @nestjs/swagger en
 * dérive le schéma OpenAPI, jamais instanciées (cf. catalog/interface/dto).
 */
export class FuelPriceResponse {
  @ApiProperty({ enum: FUEL_TYPES })
  code!: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 1.689,
    description: 'Prix au litre en euros, null pendant une rupture déclarée sans prix',
  })
  price!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Déclaration du prix par la station (ISO 8601) — pas la date de notre import',
  })
  updatedAt!: string | null;

  @ApiProperty({ description: 'Vendu, avec un prix, et sans rupture en cours' })
  available!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Début de la rupture en cours' })
  shortageSince!: string | null;

  @ApiProperty({ description: 'Prix déclaré il y a plus de `staleAfterHours` heures' })
  isStale!: boolean;
}

export class FuelStationResponse {
  @ApiProperty({ description: 'Identifiant officiel du point de vente', example: '69003001' })
  id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'TotalEnergies',
    description: 'Enseigne unifiée, d’après OpenStreetMap (ODbL) — null si inconnue',
  })
  brand!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'TotalEnergies Lyon Félix Faure',
    description: 'Nom de la station sur OpenStreetMap — null si inconnu',
  })
  name!: string | null;

  @ApiProperty({ example: '12 avenue Félix Faure' })
  address!: string;

  @ApiProperty({ example: 'Lyon' })
  city!: string;

  @ApiProperty({ example: '69003' })
  postcode!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['R', 'A'],
    description: 'R = route, A = autoroute',
  })
  roadType!: string | null;

  @ApiProperty({ example: 45.75938 })
  latitude!: number;

  @ApiProperty({ example: 4.85491 })
  longitude!: number;

  @ApiProperty({ example: 1.234, description: 'Distance au centre de recherche, à vol d’oiseau' })
  distanceKm!: number;

  @ApiProperty({ type: [FuelPriceResponse], description: 'Carburants vendus par la station' })
  fuels!: FuelPriceResponse[];

  @ApiProperty({
    description: 'Station favorite — surveillée par l’alerte de réapprovisionnement',
  })
  isFavorite!: boolean;
}

export class BrandCountResponse {
  @ApiProperty({ example: 'TotalEnergies', description: 'Enseigne unifiée (OpenStreetMap, ODbL)' })
  brand!: string;

  @ApiProperty({ example: 12, description: 'Stations de l’enseigne dans la zone' })
  stationCount!: number;
}

export class ChargeFeeResponse {
  @ApiProperty({
    enum: CHARGE_FEE_KINDS,
    description:
      'time = par heure de charge, parking = par heure d’occupation, flat = par session, ' +
      'congestion = par heure quand la station est saturée (seuils minBatteryPercent / minOccupancyPercent)',
  })
  kind!: string;

  @ApiProperty({
    example: 6,
    description: 'TTC : € par heure (time, parking, congestion) ou € par session (flat)',
  })
  price!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 45,
    description: 'Durée de session à partir de laquelle il s’applique — null : dès le départ',
  })
  afterMinutes!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 40,
    description: 'Durée de session à partir de laquelle il cesse — null : jusqu’au bout',
  })
  untilMinutes!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 80,
    description: 'Congestion : seulement si la batterie dépasse ce pourcentage',
  })
  minBatteryPercent!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 85,
    description: 'Congestion : seulement si la station est occupée au moins à ce pourcentage',
  })
  minOccupancyPercent!: number | null;
}

export class PriceRangeResponse {
  @ApiProperty({ example: 0.22 })
  min!: number;

  @ApiProperty({ example: 0.53 })
  max!: number;
}

export class ChargeOfferResponse {
  @ApiProperty({ example: 4, description: 'Nombre de points de charge identiques de la station' })
  count!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 250,
    description: 'Puissance nominale en kW — null si non renseignée',
  })
  powerKw!: number | null;

  @ApiProperty({ enum: CONNECTOR_TYPES, isArray: true, example: ['ccs'] })
  connectors!: string[];

  @ApiProperty({ description: 'Recharge déclarée gratuite (prix au kWh alors 0)' })
  free!: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0.59,
    description:
      'Prix de l’énergie TTC au kWh, sans abonnement, à l’heure priceAt de la réponse — null si inconnu',
  })
  pricePerKwh!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: PRICE_SOURCES,
    description:
      'qualicharge = tarif structuré déclaré (AFIR) ; irve = lu dans le texte libre de la base IRVE',
  })
  priceSource!: string | null;

  @ApiProperty({
    type: PriceRangeResponse,
    nullable: true,
    description: 'Prix au kWh le plus bas et le plus haut de la semaine — null s’il ne varie pas',
  })
  pricePerKwhRange!: PriceRangeResponse | null;

  @ApiProperty({
    type: [ChargeFeeResponse],
    description: 'Frais hors énergie à l’heure priceAt, hors tri (tarif QualiCharge seulement)',
  })
  fees!: ChargeFeeResponse[];

  @ApiProperty({ description: 'Les frais ne sont pas les mêmes à toute heure de la semaine' })
  feesVaryByHour!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Texte du tarif de la base IRVE, filtré et tronqué',
  })
  tariffText!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Grille tarifaire de l’opérateur' })
  tariffUrl!: string | null;
}

export class ChargingStationResponse {
  @ApiProperty({
    description: 'Identifiant de la station (id_station_itinerance)',
    example: 'FRTSLP29532',
  })
  id!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Bailly-Romainvilliers, France' })
  name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Tesla',
    description: 'Réseau unifié, d’après la base IRVE',
  })
  brand!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Tesla' })
  operator!: string | null;

  @ApiProperty({ example: 'Avenue Johannes Gutenberg' })
  address!: string;

  @ApiProperty({ example: 48.83665 })
  latitude!: number;

  @ApiProperty({ example: 2.80001 })
  longitude!: number;

  @ApiProperty({ example: 1.234, description: 'Distance au centre de recherche, à vol d’oiseau' })
  distanceKm!: number;

  @ApiProperty({
    example: 24,
    description: 'Points de charge retenus (puissance minimale appliquée)',
  })
  pointCount!: number;

  @ApiProperty({ type: Number, nullable: true, example: 250 })
  maxPowerKw!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0.52,
    description: 'Prix au kWh de l’offre la moins chère à l’heure priceAt — celui que trie sort=price',
  })
  minPricePerKwh!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Dernière mise à jour déclarée par l’aménageur (ISO 8601) — pas notre import',
  })
  updatedAt!: string | null;

  @ApiProperty({
    type: [ChargeOfferResponse],
    description: 'Points identiques regroupés, du plus puissant au moins puissant',
  })
  offers!: ChargeOfferResponse[];
}

export class FuelStationSearchResponse {
  @ApiProperty({ type: [FuelStationResponse], description: 'Vide quand fuel=electricite' })
  stations!: FuelStationResponse[];

  @ApiProperty({
    type: [ChargingStationResponse],
    description: 'Bornes de recharge — rempli seulement quand fuel=electricite',
  })
  chargingStations!: ChargingStationResponse[];

  @ApiProperty({
    description: 'Vrai si d’autres stations dépassaient le plafond de la réponse',
  })
  truncated!: boolean;

  @ApiProperty({
    type: [BrandCountResponse],
    description:
      'Enseignes présentes dans le rayon (carburant et puissance appliqués, enseigne non), par ordre alphabétique',
  })
  brands!: BrandCountResponse[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Dernier import du flux officiel (de la base IRVE pour l’électricité)',
  })
  lastImportAt!: string | null;

  @ApiProperty({ example: 72, description: 'Seuil au-delà duquel un prix est signalé ancien' })
  staleAfterHours!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'fuel=electricite : instant (ISO 8601) auquel les tarifs qui changent selon l’heure ont été lus, ' +
      'en heure de Paris — null pour les carburants',
  })
  priceAt!: string | null;
}

export class FavoriteStationResponse {
  @ApiProperty({ description: 'Identifiant officiel du point de vente', example: '69003001' })
  id!: string;

  @ApiProperty({ description: 'Date de mise en favori (ISO 8601)' })
  addedAt!: string;
}

export class ShortageOutlookResponse {
  @ApiProperty({
    example: 0.62,
    description: 'Probabilité (0 à 1) qu’une rupture commence avant `horizonEnd`',
  })
  risk!: number;

  @ApiProperty({
    enum: ['low', 'elevated', 'likely'],
    description: 'low < elevatedThreshold ≤ elevated < likelyThreshold ≤ likely',
  })
  level!: string;

  @ApiProperty({ description: 'Calcul de la prévision par le pipeline (ISO 8601)' })
  computedAt!: string;

  @ApiProperty({
    description:
      'Fin de l’horizon du modèle (computedAt + 24 h) : la rupture prévue commencerait avant cette date',
  })
  horizonEnd!: string;
}

export class RestockOutlookResponse {
  @ApiProperty({
    example: 0.71,
    description: 'Probabilité (0 à 1) que la rupture en cours se termine avant `horizonEnd`',
  })
  probability!: number;

  @ApiProperty({
    enum: ['unlikely', 'possible', 'likely'],
    description: 'unlikely < possibleThreshold ≤ possible < likelyThreshold ≤ likely',
  })
  level!: string;

  @ApiProperty({ description: 'Calcul de la prévision par le pipeline (ISO 8601)' })
  computedAt!: string;

  @ApiProperty({
    description:
      'Fin de l’horizon du modèle (computedAt + 24 h) : le retour prévu aurait lieu avant cette date',
  })
  horizonEnd!: string;
}

export class FavoriteFuelResponse extends FuelPriceResponse {
  @ApiProperty({
    type: ShortageOutlookResponse,
    nullable: true,
    description:
      'Prévision de rupture à 24 h — null si le carburant est déjà en rupture, sans modèle en service, ou prévision trop ancienne',
  })
  shortageOutlook!: ShortageOutlookResponse | null;

  @ApiProperty({
    type: RestockOutlookResponse,
    nullable: true,
    description:
      'Prévision de réapprovisionnement à 24 h — null si le carburant est disponible, en rupture depuis plus de 7 jours, sans modèle en service, ou prévision trop ancienne',
  })
  restockOutlook!: RestockOutlookResponse | null;
}

export class FavoriteStationInfoResponse {
  @ApiProperty({ type: String, nullable: true, example: 'TotalEnergies' })
  brand!: string | null;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ example: '12 avenue Félix Faure' })
  address!: string;

  @ApiProperty({ example: 'Lyon' })
  city!: string;

  @ApiProperty({ example: '69003' })
  postcode!: string;

  @ApiProperty({ type: String, nullable: true, enum: ['R', 'A'] })
  roadType!: string | null;

  @ApiProperty({ example: 45.75938 })
  latitude!: number;

  @ApiProperty({ example: 4.85491 })
  longitude!: number;

  @ApiProperty({ type: [FavoriteFuelResponse] })
  fuels!: FavoriteFuelResponse[];
}

export class FavoriteStationDetailsResponse {
  @ApiProperty({ description: 'Identifiant officiel du point de vente', example: '69003001' })
  id!: string;

  @ApiProperty({ description: 'Date de mise en favori (ISO 8601)' })
  addedAt!: string;

  @ApiProperty({
    type: FavoriteStationInfoResponse,
    nullable: true,
    description: 'null si la station n’est plus dans le flux officiel',
  })
  station!: FavoriteStationInfoResponse | null;
}

export class ShortageForecastRulesResponse {
  @ApiProperty({ example: 24, description: 'Horizon du modèle, en heures' })
  horizonHours!: number;

  @ApiProperty({ example: 2, description: 'Âge au-delà duquel une prévision est écartée' })
  maxAgeHours!: number;

  @ApiProperty({ example: 0.15 })
  elevatedThreshold!: number;

  @ApiProperty({ example: 0.5, description: 'Même seuil par défaut que l’alerte de risque' })
  likelyThreshold!: number;

  @ApiProperty({ type: String, nullable: true, description: 'Prévision retenue la plus récente' })
  computedAt!: string | null;
}

export class RestockForecastRulesResponse {
  @ApiProperty({ example: 24, description: 'Horizon du modèle, en heures' })
  horizonHours!: number;

  @ApiProperty({ example: 2, description: 'Âge au-delà duquel une prévision est écartée' })
  maxAgeHours!: number;

  @ApiProperty({ example: 0.2 })
  possibleThreshold!: number;

  @ApiProperty({ example: 0.5 })
  likelyThreshold!: number;

  @ApiProperty({ type: String, nullable: true, description: 'Prévision retenue la plus récente' })
  computedAt!: string | null;
}

export class FavoriteStationDetailsListResponse {
  @ApiProperty({
    type: [FavoriteStationDetailsResponse],
    description: 'De la plus récemment ajoutée à la plus ancienne',
  })
  stations!: FavoriteStationDetailsResponse[];

  @ApiProperty({ example: 72 })
  staleAfterHours!: number;

  @ApiProperty({ type: ShortageForecastRulesResponse })
  forecast!: ShortageForecastRulesResponse;

  @ApiProperty({ type: RestockForecastRulesResponse })
  restockForecast!: RestockForecastRulesResponse;
}
