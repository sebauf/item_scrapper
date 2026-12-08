"""Prix d'un point de charge : texte libre de l'IRVE et tarif OCPI de QualiCharge.

Les textes sont des valeurs réelles de `tarification` (base IRVE du
08/12/2026), choisies parmi les plus fréquentes.
"""
import pytest

from src.fuel.charging.ocpi import Fee, summarize_tariff
from src.fuel.charging.tariff_text import MAX_TEXT_LENGTH, price_per_kwh, read_text_tariff


@pytest.mark.parametrize(
    "text, expected",
    [
        ("0,29€ / kWh", 0.29),
        ("0,54 € TTC / kWh", 0.54),
        ("HPC 49cts/Kwh", 0.49),
        ("59 cts/kWh", 0.59),
        ("Bornes rapides: 2€ + 0.59€ / kWh", 0.59),
        ("par défaut : 6.0€ par heure d'occupation hors charge, 0.42€ par kwh de charge", 0.42),
        ("0,35€/kWh + 0,03€/min entre 6h et 18h, 15€ la session entre 18h et 6h", 0.35),
    ],
)
def test_lit_le_prix_au_kwh_suivi_de_son_unite(text, expected):
    assert price_per_kwh(text) == expected


def test_plusieurs_prix_au_kwh_retient_le_plus_eleve():
    text = (
        "entre 06:00 et 00:00 : 0.33334€ par kwh de charge, entre 00:00 et 06:00 : "
        "0.20834€ par kwh de charge, par défaut : 0.20834€ par kwh de charge"
    )
    assert price_per_kwh(text) == 0.3333


@pytest.mark.parametrize(
    "text",
    [
        "0.4916",  # nombre nu : rien ne dit qu'il compte des kWh
        "Payant",
        "Tarification au kWh plus frais de connexion éventuelles en fonction de l abonnement détenu",
        "3.75€ par heure d'occupation",  # pas un prix au kWh
        "25 €/kWh",  # coquille : invraisemblable
    ],
)
def test_sans_prix_au_kwh_lisible_rend_none(text):
    assert price_per_kwh(text) is None


def test_gratuit_vaut_zero_euro_quel_que_soit_le_texte():
    assert read_text_tariff("Inconnu", free=True).price_per_kwh == 0.0


def test_isole_l_url_de_la_grille_tarifaire():
    tariff = read_text_tariff("https://www.e-vadea.fr/fr/tarifs", free=False)

    assert tariff.url == "https://www.e-vadea.fr/fr/tarifs"
    assert tariff.text is None
    assert tariff.price_per_kwh is None


@pytest.mark.parametrize(
    "text",
    [
        "Inconnu",
        "-",
        "TRUE",
        "PAYANT",
        "FR*S61_GA",  # un chiffre, mais aucune unité
        "Les tarifs de recharge peuvent varier en fonction de plusieurs facteurs, y compris le "
        "fournisseur de services. Il est recommandé de consulter l'application mobile associée.",
    ],
)
def test_le_bruit_n_est_pas_affiche(text):
    assert read_text_tariff(text, free=False).text is None


def test_un_texte_tarifaire_est_affiche_tronque():
    long_text = "par défaut : 0.4667€ par kwh de charge, " * 10

    text = read_text_tariff(long_text, free=False).text

    assert text.startswith("par défaut : 0.4667€ par kwh")
    assert len(text) == MAX_TEXT_LENGTH
    assert text.endswith("…")


# --- Tarifs OCPI (QualiCharge) -------------------------------------------------


def tariff(*elements, **extra):
    return {"currency": "EUR", "type": "AD_HOC_PAYMENT", "elements": list(elements), **extra}


def element(*components, **restrictions):
    return {"price_components": list(components), "restrictions": restrictions or None}


def component(kind, price, **extra):
    return {"type": kind, "price": price, **extra}


def test_ocpi_tarif_ttc_tel_quel():
    summary = summarize_tariff(tariff(element(component("ENERGY", 0.59)), tax_included="YES"))

    assert summary.price_per_kwh == 0.59
    assert summary.fees == ()


@pytest.mark.parametrize(
    "extra, expected",
    [
        ({}, 0.6),  # OCPI 2.2 : hors taxes, TVA française par défaut
        ({"tax_included": "NO"}, 0.6),
    ],
)
def test_ocpi_tarif_hors_taxes_majore_de_la_tva(extra, expected):
    summary = summarize_tariff(tariff(element(component("ENERGY", 0.5)), **extra))

    assert summary.price_per_kwh == expected


def test_ocpi_tva_explicite_du_composant():
    summary = summarize_tariff(tariff(element(component("ENERGY", 0.5, vat=5.5))))

    assert summary.price_per_kwh == 0.5275


def test_ocpi_retient_le_prix_d_energie_le_plus_eleve_et_isole_les_frais():
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.39), start_time="22:00", end_time="07:00"),
            element(component("ENERGY", 0.49), component("FLAT", 1.0)),
            element(component("TIME", 6.0), min_duration=2700),
            element(component("PARKING_TIME", 12.0), min_duration=3600),
            tax_included="YES",
        )
    )

    assert summary.price_per_kwh == 0.49
    assert summary.fees == (
        Fee(kind="flat", price=1.0, after_minutes=None),
        Fee(kind="parking", price=12.0, after_minutes=60),
        Fee(kind="time", price=6.0, after_minutes=45),
    )


def test_ocpi_ignore_les_elements_de_reservation():
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.45)),
            element(component("ENERGY", 2.0), reservation="RESERVATION"),
            tax_included="YES",
        )
    )

    assert summary.price_per_kwh == 0.45


def test_ocpi_un_frais_nul_n_est_pas_un_frais():
    summary = summarize_tariff(
        tariff(element(component("ENERGY", 0.45), component("FLAT", 0)), tax_included="YES")
    )

    assert summary.fees == ()


@pytest.mark.parametrize(
    "value",
    [
        tariff(element(component("ENERGY", 0.4)), currency="CHF"),
        tariff(),
        tariff(element(component("ENERGY", "gratuit"))),
        tariff(element(component("ENERGY", -1))),
    ],
)
def test_ocpi_inexploitable_rend_none(value):
    assert summarize_tariff(value) is None
