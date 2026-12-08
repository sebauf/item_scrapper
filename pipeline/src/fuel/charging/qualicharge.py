"""Registre des tarifs QualiCharge → tarif en vigueur de chaque point de charge.

QualiCharge est la plateforme de l'État (DGEC) qui collecte les données des
bornes pour la réglementation européenne AFIR (règlement 2023/1804, art. 20 :
depuis le 14/04/2025, le prix « ad hoc » — sans abonnement — doit être publié,
au kWh à partir de 50 kW). Les aménageurs en courant continu qui veulent des
certificats d'électricité renouvelable sont tenus de s'y connecter : le
registre couvre donc surtout la **charge rapide**, là où le texte libre de la
base IRVE est le plus pauvre (5,2 % de prix lisibles à 150 kW et plus).

Source : la ressource `qualicharge-irve-tarifs` du jeu « Infrastructures de
recharge pour véhicules électriques - Données ouvertes » (data.gouv.fr,
Licence Ouverte), régénérée chaque nuit. Une ligne par tarif actif, colonnes
d'après la requête d'export de QualiCharge (`src/opendata/data7.yaml`) :

- `raw` : l'objet OCPI `Tariff`, en JSON (cf. ocpi.py) ;
- `start` / `end` : période de validité (`end` vide = sans fin) ;
- `id_pdc_itinerance` : liste JSON des points de charge concernés — le même
  identifiant que la base IRVE, d'où une jointure exacte.

L'URL data.gouv.fr redirige (302) vers
`proxy.transport.data.gouv.fr/resource/qualicharge-irve-ocpi-tarifs` : un CSV
non compressé d'environ 6 Mo. **Vérifié sur le fichier réel** le 08/12/2026
(7 763 tarifs, 35 990 points avec un tarif en vigueur, dont 35 928 présents
dans la base IRVE ; même résultat dans l'import de production). La lecture
reste tolérante (une ligne illisible est ignorée, pas fatale), avec une
erreur explicite si les colonnes attendues manquent — l'import garde alors
les prix QualiCharge déjà connus.
"""
import csv
import gzip
import io
import json
import sys
from datetime import datetime, timezone
from urllib.request import Request, urlopen

from src.fuel.charging.ocpi import TariffSummary, summarize_tariff

TARIFFS_URL = "https://www.data.gouv.fr/api/1/datasets/r/95b787a1-3c50-4bad-a51c-fa90ccc6661c"

REQUIRED_COLUMNS = {"raw", "start", "end", "id_pdc_itinerance"}

REQUEST_TIMEOUT_SECONDS = 120


def fetch_tariffs(now: datetime, url: str = TARIFFS_URL) -> dict[str, TariffSummary]:
    """Télécharge le registre. Lève OSError / ValueError s'il est inexploitable."""
    request = Request(url, headers={"Accept": "text/csv, */*"})
    with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        raw = response.read()
    content = gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw
    tariffs = parse_tariffs_csv(content.decode("utf-8-sig"), now)
    if not tariffs:
        raise ValueError("registre des tarifs QualiCharge vide ou illisible")
    return tariffs


def parse_tariffs_csv(text: str, now: datetime) -> dict[str, TariffSummary]:
    """Point de charge → résumé du tarif en vigueur à `now` (UTC naïf).

    Deux tarifs en vigueur pour un même point (un nouveau tarif publié avant
    la fin de l'ancien) : le plus récemment entré en vigueur l'emporte.
    """
    # Un tarif OCPI détaillé dépasse la limite par défaut de 128 Ko par champ.
    csv.field_size_limit(sys.maxsize)
    reader = csv.DictReader(io.StringIO(text))
    missing = REQUIRED_COLUMNS - set(reader.fieldnames or [])
    if missing:
        raise ValueError(f"colonnes absentes du registre QualiCharge : {sorted(missing)}")

    best: dict[str, tuple[datetime, TariffSummary]] = {}
    for row in reader:
        start = _to_utc(row.get("start"))
        end = _to_utc(row.get("end"))
        if start is None or start > now or (end is not None and end <= now):
            continue
        summary = _summary(row.get("raw"))
        if summary is None:
            continue
        for pdc in _charge_points(row.get("id_pdc_itinerance")):
            if pdc not in best or best[pdc][0] < start:
                best[pdc] = (start, summary)
    return {pdc: summary for pdc, (_, summary) in best.items()}


def _summary(raw: str | None) -> TariffSummary | None:
    try:
        tariff = json.loads(raw or "")
    except ValueError:
        return None
    return summarize_tariff(tariff) if isinstance(tariff, dict) else None


def _charge_points(raw: str | None) -> list[str]:
    try:
        ids = json.loads(raw or "[]")
    except ValueError:
        return []
    return [i.strip() for i in ids if isinstance(i, str) and i.strip()] if isinstance(ids, list) else []


def _to_utc(value: str | None) -> datetime | None:
    """Horodatage avec fuseau (Postgres `timestamptz`) → UTC naïf, comme la base."""
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.strip())
    except ValueError:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed
