#!/usr/bin/env python3
"""Hook UserPromptSubmit : la première demande d'une session passe par le skill
`grilling` (l'interrogatoire de grill-me) avant toute action.

Le hook ne lance rien lui-même : il ajoute au contexte du modèle l'instruction
d'appeler l'outil Skill avec « grilling ». C'est `grilling` et non `grill-me`
parce que grill-me porte `disable-model-invocation: true` — le modèle n'a pas
le droit de l'appeler, seul un humain le peut avec /grill-me — et que tout
son contenu est « appelle grilling ».

Échappatoires (le hook se tait) :
- ce n'est pas la première demande humaine de la session ;
- la demande commence par « / » : commande ou skill choisi explicitement ;
- la demande contient #nogrill ;
- CLAUDE_NO_GRILL=1 dans l'environnement : à poser sur un environnement cloud
  qui sert des sessions sans humain pour répondre (tâches planifiées…).

Tout échec de lecture laisse passer la demande sans rien ajouter : ce hook ne
doit jamais bloquer une demande.
"""

import json
import os
import sys

OPT_OUT_TAG = "#nogrill"

INSTRUCTION = (
    "Première demande de la session. Avant d'agir, appelle l'outil Skill avec "
    "« grilling » (le skill grill-me du dépôt) et interroge l'utilisateur sur "
    "cette demande jusqu'à une compréhension partagée : les faits que le dépôt "
    "ou l'environnement peuvent établir, cherche-les toi-même ; les décisions "
    "lui reviennent. Pose chaque série de questions avec l'outil "
    "AskUserQuestion, jamais en texte libre : au plus 4 questions par appel "
    "(une série plus longue se découpe en plusieurs appels), 2 à 4 options "
    "chacune, ta recommandation en première option suffixée « (Recommandé) », "
    "les faits établis dans la question elle-même (l'utilisateur ne voit que "
    "la fenêtre de question). N'écris ni ne modifie rien avant sa confirmation. "
    "Seule exception : une pure question d'information, qui n'engage aucun "
    "plan ni aucune décision — réponds-y directement. "
    f"(L'utilisateur peut sauter cette étape en ajoutant {OPT_OUT_TAG} à sa demande.)"
)


def prompt_text(entry):
    """Texte d'une demande humaine du transcript, ou None pour tout le reste
    (résultats d'outils, messages méta, sorties de commandes locales)."""
    if entry.get("type") != "user" or entry.get("isMeta"):
        return None
    content = entry.get("message", {}).get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        if any(block.get("type") == "tool_result" for block in content):
            return None
        text = "".join(b.get("text", "") for b in content if b.get("type") == "text")
    else:
        return None
    # Commandes slash et sorties de commandes locales sont des balises, pas des demandes.
    if text.lstrip().startswith("<"):
        return None
    return text


def has_earlier_prompt(transcript_path, current_prompt):
    """Vrai si le transcript contient déjà une demande humaine autre que celle
    en cours (qu'elle y soit déjà écrite ou non au moment du hook)."""
    if not transcript_path or not os.path.exists(transcript_path):
        return False
    with open(transcript_path, encoding="utf-8") as transcript:
        for line in transcript:
            try:
                text = prompt_text(json.loads(line))
            except (ValueError, AttributeError):
                continue
            if text is not None and text.strip() != current_prompt.strip():
                return True
    return False


def should_grill(event):
    prompt = event.get("prompt") or ""
    if os.environ.get("CLAUDE_NO_GRILL") == "1":
        return False
    if prompt.lstrip().startswith("/") or OPT_OUT_TAG in prompt.lower():
        return False
    return not has_earlier_prompt(event.get("transcript_path"), prompt)


def main():
    try:
        event = json.load(sys.stdin)
        if not should_grill(event):
            return
    except Exception:  # noqa: BLE001 — ne jamais bloquer une demande
        return
    json.dump(
        {
            "hookSpecificOutput": {
                "hookEventName": "UserPromptSubmit",
                "additionalContext": INSTRUCTION,
            }
        },
        sys.stdout,
        ensure_ascii=False,
    )


if __name__ == "__main__":
    main()
