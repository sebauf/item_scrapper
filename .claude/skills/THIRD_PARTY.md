# Skills tiers

Copiés tels quels depuis le répertoire [skills.sh](https://skills.sh), sous
licence MIT (le fichier `LICENSE` de chaque dossier reprend celle de l'auteur).
Aucun n'est modifié : pour les mettre à jour, recopier le dossier depuis le
dépôt d'origine, relire le diff (ce sont des instructions données au modèle),
puis mettre à jour le commit ci-dessous.

| Skill | Dépôt d'origine | Chemin | Commit |
|---|---|---|---|
| `grill-me` | [mattpocock/skills](https://github.com/mattpocock/skills) | `skills/productivity/grill-me/SKILL.md` | `58af1d7` (2026-12-03) |
| `grilling` | [mattpocock/skills](https://github.com/mattpocock/skills) | `skills/productivity/grilling/SKILL.md` | `58af1d7` (2026-12-03) |
| `domain-driven-design` | [wondelai/skills](https://github.com/wondelai/skills) | `domain-driven-design/` | `436074a` (2026-11-30) |
| `clean-ddd-hexagonal` | [ccheney/robust-skills](https://github.com/ccheney/robust-skills) | `skills/clean-ddd-hexagonal/` | `0eea7b0` (2026-09-12) |

`grill-me` ne contient qu'une ligne, « appelle le skill `grilling` » : les deux
vont ensemble. `grill-me` porte `disable-model-invocation: true` (seul un
humain le lance, par `/grill-me`) ; c'est donc `grilling` que le hook
`.claude/hooks/first-prompt-grilling.py` fait appeler au modèle.

Le **mode d'interrogation** est une règle du dépôt, pas du skill : chaque série
de questions passe par l'outil `AskUserQuestion` (cf. `CLAUDE.md`, section
Skills, et l'instruction du hook). Elle vit hors de `grilling/SKILL.md` pour
que celui-ci reste une copie conforme, remplaçable par simple recopie.

Les deux skills DDD sont génériques : quand ils contredisent une convention
assumée du dépôt (`CLAUDE.md`, skill `clean-code`), la convention du dépôt
l'emporte — par exemple, le côté lecture du backend lit Mongo directement,
sans agrégat ni repository, parce qu'il n'a aucun invariant à protéger.
