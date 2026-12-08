"""Base nationale consolidée des IRVE → documents `charging_stations`.

Source : « Base nationale consolidée IRVE - données statiques » du Point
d'Accès National transport.data.gouv.fr (Licence Ouverte), schéma
`etalab/schema-irve-statique` 2.3.1, dédoublonnée, régénérée chaque nuit vers
3 h UTC. Une ligne par **point de charge** (`id_pdc_itinerance`) — 181 156
points dans 53 664 stations le 08/12/2026, ~130 Mo de CSV.

On lit l'URL `proxy.transport.data.gouv.fr` (l'`original_url` de la ressource)
plutôt que le lien `…/download`, qui redirige vers data.gouv.fr : un hôte de
moins dont dépendre.

Colonnes retenues, et pourquoi :

- `consolidated_longitude` / `consolidated_latitude` plutôt que
  `coordonneesXY` : la consolidation y a déjà remis dans l'ordre les
  coordonnées saisies à l'envers (24 176 points le 08/12) ;
- `puissance_nominale` (kW) : 0 (8 105 points) veut dire « non renseignée »,
  pas une borne de 0 kW ;
- `nom_enseigne` → réseau (cf. networks.py) ; `nom_operateur` gardé à part ;
- `gratuit` et `tarification` → prix lu dans le texte (cf. tariff_text.py),
  quand QualiCharge n'a pas de prix structuré pour ce point ;
- `date_maj` : date de mise à jour **par l'aménageur**, pas notre import.
"""
import csv
import io
from collections.abc import Iterator
from datetime import datetime
from urllib.request import Request, urlopen

from src.fuel.charging.networks import normalize_network
from src.fuel.charging.ocpi import TariffSummary
from src.fuel.charging.tariff_text import read_text_tariff

IRVE_URL = "https://proxy.transport.data.gouv.fr/resource/consolidation-transport-irve-statique"

REQUEST_TIMEOUT_SECONDS = 300

# Colonne IRVE → code de prise exposé par l'API.
CONNECTOR_COLUMNS = {
    "prise_type_2": "type2",
    "prise_type_combo_ccs": "ccs",
    "prise_type_chademo": "chademo",
    "prise_type_ef": "ef",
    "prise_type_autre": "other",
}

PRICE_SOURCE_QUALICHARGE = "qualicharge"
PRICE_SOURCE_IRVE = "irve"


def stream_rows(url: str = IRVE_URL) -> Iterator[dict]:
    """Lignes du CSV, lues au fil du téléchargement : le fichier entier tient
    en mémoire, mais ses 181 k dictionnaires Python, non."""
    request = Request(url, headers={"Accept": "text/csv"})
    with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        yield from csv.DictReader(io.TextIOWrapper(response, encoding="utf-8-sig", newline=""))


def parse_charge_point(row: dict, imported_at: datetime, tariff: TariffSummary | None = None) -> dict | None:
    """Document `charging_stations`, ou None si le point est inexploitable
    (sans identifiant, ou impossible à placer sur la carte)."""
    charge_point_id = _clean(row.get("id_pdc_itinerance"))
    location = _location(row)
    if charge_point_id is None or location is None:
        return None

    free = (row.get("gratuit") or "").strip().lower() == "true"
    text = read_text_tariff(row.get("tarification"), free)
    structured_price = tariff.price_per_kwh if tariff else None
    price_source = None
    if structured_price is not None:
        price_source = PRICE_SOURCE_QUALICHARGE
    elif text.price_per_kwh is not None:
        price_source = PRICE_SOURCE_IRVE

    return {
        "_id": charge_point_id,
        "stationId": _clean(row.get("id_station_itinerance")),
        "stationName": _clean(row.get("nom_station")),
        "address": _clean(row.get("adresse_station")) or "",
        "location": location,
        "brand": normalize_network(row.get("nom_enseigne")),
        "operator": _clean(row.get("nom_operateur")),
        "powerKw": _power(row.get("puissance_nominale")),
        "connectors": [code for column, code in CONNECTOR_COLUMNS.items() if _is_true(row.get(column))],
        "free": free,
        "pricePerKwh": structured_price if structured_price is not None else text.price_per_kwh,
        "priceSource": price_source,
        "fees": [fee.to_document() for fee in tariff.fees] if tariff else [],
        # Tarif qui change selon l'heure (cf. ocpi.py) : ses périodes et, pour
        # chaque heure de la semaine à Paris, l'indice de la sienne — le
        # backend y lit le prix de l'heure de la requête. Absent (None) : le
        # prix et les frais ci-dessus valent à toute heure.
        "tariffPeriods": [period.to_document() for period in tariff.periods] if tariff and tariff.hours else None,
        "tariffHours": list(tariff.hours) if tariff and tariff.hours else None,
        "pricePerKwhRange": _range(tariff),
        "feesVaryByHour": bool(tariff and tariff.fees_vary_by_hour),
        # Le texte libre ne sert qu'à défaut du tarif structuré : affichés
        # ensemble, ils se contrediraient souvent (texte jamais mis à jour).
        "tariffText": None if price_source == PRICE_SOURCE_QUALICHARGE else text.text,
        "tariffUrl": text.url,
        "updatedAt": _date(row.get("date_maj")),
        "importedAt": imported_at,
    }


def _range(tariff: TariffSummary | None) -> dict | None:
    price_range = tariff.price_range if tariff else None
    if price_range is None:
        return None
    low, high = price_range
    return {"min": low, "max": high}


def _clean(value: str | None) -> str | None:
    cleaned = " ".join((value or "").split())
    return cleaned or None


def _is_true(value: str | None) -> bool:
    return (value or "").strip().lower() == "true"


def _float(value: str | None) -> float | None:
    try:
        return float((value or "").strip().replace(",", "."))
    except ValueError:
        return None


def _location(row: dict) -> dict | None:
    lng = _float(row.get("consolidated_longitude"))
    lat = _float(row.get("consolidated_latitude"))
    if lng is None or lat is None or abs(lng) > 180 or abs(lat) > 90 or (lng == 0 and lat == 0):
        return None
    # GeoJSON : longitude d'abord, comme `fuel_stations.location`.
    return {"type": "Point", "coordinates": [round(lng, 6), round(lat, 6)]}


def _power(value: str | None) -> float | None:
    power = _float(value)
    if power is None or power <= 0:
        return None
    return round(power, 1)


def _date(value: str | None) -> datetime | None:
    try:
        return datetime.fromisoformat((value or "").strip()[:10])
    except ValueError:
        return None
