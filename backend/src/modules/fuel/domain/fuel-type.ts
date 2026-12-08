/**
 * Carburants publiés par le flux officiel « Prix des carburants ».
 *
 * Les codes sont ceux des colonnes de l'API (`gazole_prix`, `e10_prix`…),
 * repris tels quels par l'import (pipeline/src/fuel/import_stations.py) : un
 * seul vocabulaire de la source jusqu'au frontend. Les libellés affichés
 * (« SP95-E10 »…) sont une affaire de présentation et vivent côté frontend.
 */
export const FUEL_TYPES = ['gazole', 'e10', 'sp98', 'sp95', 'e85', 'gplc'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

export function isFuelType(value: string): value is FuelType {
  return (FUEL_TYPES as readonly string[]).includes(value);
}

/**
 * L'électricité, cherchable sur la carte comme un carburant, mais **hors** de
 * `FUEL_TYPES` : ce vocabulaire sert aussi aux carburants surveillés du profil,
 * aux favoris et aux prévisions de rupture, qui n'ont pas de sens pour une
 * borne. Ses points de charge viennent d'une autre collection
 * (`charging_stations`, écrite par pipeline/src/fuel/charging/).
 */
export const ELECTRICITY = 'electricite' as const;

/** Ce qu'une recherche sur la carte peut demander : un carburant ou l'électricité. */
export const ENERGY_TYPES = [...FUEL_TYPES, ELECTRICITY] as const;
export type EnergyType = (typeof ENERGY_TYPES)[number];

export function isEnergyType(value: string): value is EnergyType {
  return (ENERGY_TYPES as readonly string[]).includes(value);
}
