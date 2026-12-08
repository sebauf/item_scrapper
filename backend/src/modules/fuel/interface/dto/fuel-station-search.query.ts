import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { ELECTRICITY, ENERGY_TYPES } from '../../domain/fuel-type';
import {
  DEFAULT_RADIUS_KM,
  MAX_BRAND_LENGTH,
  MAX_MIN_POWER_KW,
  MAX_RADIUS_KM,
  RawStationSearch,
  STATION_SORT_OPTIONS,
} from '../../domain/station-search';

/**
 * Paramètres de recherche de stations. Comme `ProductListQueryDto`, ne déclare
 * que la *forme* : c'est `StationSearch.create` qui valide et interprète.
 *
 * `lat` et `lng` sont `@IsOptional` ici alors qu'ils sont obligatoires : leur
 * absence est refusée par le domaine, avec un message métier plutôt que la
 * réponse générique de class-validator.
 */
export class FuelStationSearchQueryDto implements RawStationSearch {
  @ApiProperty({ description: 'Latitude du centre de recherche (WGS 84)', example: '45.7578' })
  @IsOptional()
  @IsString()
  lat?: string;

  @ApiProperty({ description: 'Longitude du centre de recherche (WGS 84)', example: '4.8320' })
  @IsOptional()
  @IsString()
  lng?: string;

  @ApiPropertyOptional({
    description: `Rayon de recherche en km, au plus ${MAX_RADIUS_KM}`,
    default: String(DEFAULT_RADIUS_KM),
  })
  @IsOptional()
  @IsString()
  radiusKm?: string;

  @ApiPropertyOptional({
    enum: ENERGY_TYPES,
    description: `Ne garder que les stations qui le vendent — « ${ELECTRICITY} » cherche des bornes de recharge (réponse dans \`chargingStations\`)`,
  })
  @IsOptional()
  @IsString()
  fuel?: string;

  @ApiPropertyOptional({
    enum: STATION_SORT_OPTIONS,
    default: 'distance',
    description: '« price » exige « fuel »',
  })
  @IsOptional()
  @IsString()
  sort?: string;

  @ApiPropertyOptional({
    example: 'TotalEnergies',
    maxLength: MAX_BRAND_LENGTH,
    description: 'Ne garder que cette enseigne — libellé exact, tel que renvoyé dans `brands`',
  })
  @IsOptional()
  @IsString()
  brand?: string;

  @ApiPropertyOptional({
    example: '50',
    description: `Puissance minimale des points de charge, en kW (au plus ${MAX_MIN_POWER_KW}) — exige « fuel=${ELECTRICITY} »`,
  })
  @IsOptional()
  @IsString()
  minPowerKw?: string;
}
