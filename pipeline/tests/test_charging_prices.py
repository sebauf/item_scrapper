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


# --- Tarifs OCPI : heure par heure (règle du premier élément applicable) -------


def slot(day, hour):
    """Case de la grille : lundi = 0, heure de Paris."""
    return day * 24 + hour


def period_at(summary, day, hour):
    return summary.periods[summary.hours[slot(day, hour)]]


def test_ocpi_prix_selon_l_heure_premier_element_applicable():
    # Forme réelle d'un tarif Tesla du registre (08/12/2026) : le dernier
    # élément, sans restriction, n'est jamais atteint (toutes les heures sont
    # couvertes avant lui).
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.22), start_time="00:00:00", end_time="08:00:00"),
            element(component("ENERGY", 0.53), start_time="08:00:00", end_time="21:00:00"),
            element(component("ENERGY", 0.22), start_time="21:00:00", end_time="00:00:00"),
            element(component("ENERGY", 0.47)),
            tax_included="YES",
        )
    )

    assert summary.price_per_kwh == 0.53  # pire cas de la semaine
    assert len(summary.hours) == 168
    assert period_at(summary, 0, 7).price_per_kwh == 0.22
    assert period_at(summary, 0, 8).price_per_kwh == 0.53
    assert period_at(summary, 6, 20).price_per_kwh == 0.53
    assert period_at(summary, 6, 21).price_per_kwh == 0.22
    assert summary.price_range == (0.22, 0.53)
    assert summary.fees_vary_by_hour is False


def test_ocpi_plage_qui_passe_minuit_et_jours_de_la_semaine():
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.30), start_time="22:00", end_time="06:00"),
            element(component("ENERGY", 0.40), day_of_week=["SATURDAY", "SUNDAY"]),
            element(component("ENERGY", 0.50)),
            tax_included="YES",
        )
    )

    assert period_at(summary, 2, 23).price_per_kwh == 0.30
    assert period_at(summary, 3, 5).price_per_kwh == 0.30
    assert period_at(summary, 3, 6).price_per_kwh == 0.50
    assert period_at(summary, 5, 12).price_per_kwh == 0.40
    assert period_at(summary, 6, 23).price_per_kwh == 0.30


def test_ocpi_tarif_constant_n_a_pas_de_grille():
    summary = summarize_tariff(
        tariff(element(component("ENERGY", 0.4083), start_time="00:00", end_time="23:59"), tax_included="YES")
    )

    assert summary.price_per_kwh == 0.4083
    assert (summary.periods, summary.hours) == ((), ())
    assert summary.price_range is None


def test_ocpi_condition_de_session_inconnue_compte_en_pire_cas():
    # Un élément réservé à une puissance minimale est un prix *possible* : il
    # compte, mais n'arrête pas la recherche du premier élément sans condition.
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.35), min_power=9999),
            element(component("ENERGY", 0.45)),
            element(component("ENERGY", 0.99)),
            tax_included="YES",
        )
    )

    assert summary.price_per_kwh == 0.45
    assert summary.hours == ()


def test_ocpi_un_element_inaccessible_ne_releve_plus_le_prix():
    # Avant : le plus élevé de tous les éléments (0,375) ; un élément jamais
    # atteint (masqué par un élément sans restriction) ne compte plus.
    summary = summarize_tariff(
        tariff(element(component("ENERGY", 0.30)), element(component("ENERGY", 0.375)), tax_included="YES")
    )

    assert summary.price_per_kwh == 0.30


def test_ocpi_gratuite_du_debut_puis_frais_jusqu_a_une_duree():
    # Forme réelle (opérateur ETI, TVA 20 %) : stationnement gratuit 10 min
    # puis 3,334 € HT/h de 8 h à 20 h ; la nuit, payant de 10 à 40 min puis
    # gratuit.
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.2917, vat=20)),
            element(component("PARKING_TIME", 0.0), start_time="08:00", end_time="20:00", max_duration=600),
            element(component("PARKING_TIME", 3.334, vat=20), start_time="08:00", end_time="20:00"),
            element(component("PARKING_TIME", 0.0), start_time="20:00", end_time="08:00", max_duration=600),
            element(component("PARKING_TIME", 3.334, vat=20), start_time="20:00", end_time="08:00", max_duration=2400),
            element(component("PARKING_TIME", 0.0), start_time="20:00", end_time="08:00"),
        )
    )

    assert summary.price_per_kwh == 0.35
    assert period_at(summary, 0, 12).fees == (Fee(kind="parking", price=4.0008, after_minutes=10),)
    assert period_at(summary, 0, 23).fees == (
        Fee(kind="parking", price=4.0008, after_minutes=10, until_minutes=40),
    )
    assert summary.price_range is None
    assert summary.fees_vary_by_hour is True
    # Repli sans l'heure : les frais de toutes les heures.
    assert summary.fees == (
        Fee(kind="parking", price=4.0008, after_minutes=10),
        Fee(kind="parking", price=4.0008, after_minutes=10, until_minutes=40),
    )


def test_ocpi_frais_gratuit_la_nuit():
    summary = summarize_tariff(
        tariff(
            element(component("ENERGY", 0.47)),
            element(component("PARKING_TIME", 0.0), start_time="23:00", end_time="07:00"),
            element(component("PARKING_TIME", 3.75), min_duration=1800),
            tax_included="YES",
        )
    )

    assert period_at(summary, 1, 2).fees == ()
    assert period_at(summary, 1, 14).fees == (Fee(kind="parking", price=3.75, after_minutes=30),)


def test_ocpi_frais_de_congestion_avec_ses_seuils():
    # Forme réelle d'un tarif Tesla : 5 minutes gratuites, puis 30 €/h, quand
    # la station est occupée à 85 % et la batterie au-delà de 80 %.
    summary = summarize_tariff(
        tariff(
            element(
                component("CONGESTION_TIME", 0.0),
                max_duration=300,
                min_duration=0,
                min_vehicle_soc=80,
                min_congestion_threshold=85,
            ),
            element(component("CONGESTION_TIME", 30.0), min_vehicle_soc=80, min_congestion_threshold=85),
            element(component("ENERGY", 0.46)),
            tax_included="YES",
        )
    )

    assert summary.price_per_kwh == 0.46
    assert summary.fees == (
        Fee(
            kind="congestion",
            price=30.0,
            after_minutes=5,
            min_battery_percent=80,
            min_occupancy_percent=85,
        ),
    )
    assert summary.hours == ()


def test_ocpi_frais_sous_condition_inconnue_compte_en_pire_cas():
    # Les deux éléments peuvent s'appliquer (min_kwh inconnu d'avance) : on
    # affiche le plus cher, et le second n'est pas oublié s'il l'était.
    def parking(first, second):
        return summarize_tariff(
            tariff(
                element(component("ENERGY", 0.38), component("PARKING_TIME", first), min_kwh=0.1),
                element(component("PARKING_TIME", second)),
                tax_included="YES",
            )
        ).fees

    assert parking(6.0, 2.0) == (Fee(kind="parking", price=6.0, after_minutes=None),)
    assert parking(2.0, 6.0) == (Fee(kind="parking", price=6.0, after_minutes=None),)
