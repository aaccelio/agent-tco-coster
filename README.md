# Agent TCO — modèle de coût complet pour la stack Copilot Studio

Application web sans dépendances qui **décompose et anticipe** le coût d’un agent Copilot Studio / Power Platform, puis mutualise la facturation d’un portefeuille multi-agents. Le classeur PDE→TSA est uniquement une **fixture de validation** : il ne pilote pas le moteur.

## Principe

```text
coût mensuel = Σ lignes fixes + Σ (driver de volume × consommation unitaire × prix sourcé)
crédits facturables = max(0, crédits bruts actifs − capacités contractuelles incluses)
TCO nominal = Σ coûts mensuels
TCO actualisé = Σ coût mensuel / (1 + taux annuel)^(mois / 12)
```

Trois couches strictement séparées :

1. **Catalogue de prix** (`js/catalog.js` → `PRICES`) : seuls chiffres durs, avec unité, devise, source, statut (`provided` / `hypothesis` / `to-verify`) et lien documentaire. Règle maintenue : aucun prix sans preuve.
2. **Drivers de volume** (`DRIVERS`) : messages, runs, utilisateurs, rampes, profil de tokens, stockage, environnements hors PROD, bénéfices et hypothèses financières.
3. **Composants du baseline** (`COMPONENTS`) : les 16 composants techniques ; le statut `écarté` met à zéro leurs lignes de coût.

Les lignes (`LINES`) portent une catégorie, un comportement fixe/variable, un composant et une formule explicite.

## Exécuter

Aucun build et aucune dépendance : ouvrir `index.html`, ou servir uniquement en loopback :

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Puis ouvrir `http://127.0.0.1:8000`.

## Onglets

1. **Catalogue de prix** — prix unitaires sourcés et modifiables.
2. **Baseline — 16 composants** — matrice de statuts et coût run-rate par composant.
3. **Volumes & croissance** — drivers métier, capacités incluses, rampes, hors PROD, inflation et actualisation.
4. **Projection / TCO** — KPI annuels, TCO nominal et NPV, projection annuelle, optimisation PAYG/prépayé, détail des lignes et ROI nominal.
5. **Scénarios & sensibilités** — scénarios bas/central/haut, sensibilités dérivées des valeurs courantes et tornado priorisant les drivers.
6. **Validation & cohérence** — trois fixtures indépendantes et invariants de la saisie courante ; contrôles portefeuille lorsqu’il est actif.
7. **Portefeuille multi-agents** — profils figés, facturation tenant commune, ventilation par agent et comparaison aux calculs séparés.
8. **Sources & limites** — provenance de chaque prix et conventions de calcul.

## Conventions de calcul

- **Facturation des crédits** : `payg`, `prepaid` ou `compare`. Le mode `compare` affiche les deux options et retient explicitement la moins chère du mois ; le mode appliqué est visible dans les KPI et les exports.
- **Capacités M365 incluses** : déduites des crédits bruts et plafonnées à la consommation. La valeur par défaut est 0 tant que la capacité contractuelle n’est pas prouvée.
- **Prépayé** : par défaut, les packs sont calculés chaque mois sans report. Le mode `full` cumule les crédits et les packs facturés mensuellement ; c’est une hypothèse à valider contractuellement.
- **Environnements hors PROD** : le nombre d’environnements et le facteur de volume s’appliquent aux crédits et au stockage. Les coûts fixes par environnement sont saisis séparément ; les licences utilisateurs ne sont pas dupliquées.
- **Rampes** : utilisateurs et volumes ont des rampes linéaires indépendantes.
- **Inflation** : composition mensuelle de tous les prix à partir du mois 2.
- **NPV** : actualisation des coûts en fin de mois. Les bénéfices et ROI run-rate restent nominaux.
- **Portefeuille** : chaque ajout fige les paramètres de l’agent courant. La facturation des crédits, la capacité PAYG, le FX, l’inflation, l’actualisation et l’horizon communs viennent des paramètres courants. Les coûts communs sont ventilés au prorata des crédits facturables, ou à parts égales si la consommation est nulle. Le moteur compare aussi le portefeuille à des calculs séparés avec les mêmes paramètres communs. À mode fixe, la mutualisation ne doit pas augmenter le coût. En mode `compare`, un écart négatif est possible lorsque les agents préfèreraient des modes différents séparément ; il est affiché comme un arbitrage, pas comme une incohérence.

## Import, persistance et exports

- La saisie et le portefeuille sont persistés dans `localStorage` (clé `agent-tco-coster-v2`).
- **Importer JSON** valide les paramètres, bornes, listes et statuts ; les valeurs ajustées sont signalées et les contenus affichés sont échappés.
- **Exporter JSON** contient les entrées, les statuts, le résumé, toute la projection mensuelle/annuelle, les lignes run-rate et le portefeuille.
- **CSV lignes** exporte le run-rate ; **CSV projection** exporte les lignes mensuelles et annuelles avec crédits et NPV.
- **Rapport Markdown** contient les KPI, l’optimisation de facturation, les projections, scénarios, lignes et sources.

## Vérifier

```bash
npm test           # moteur, IO, fixtures, 36 scénarios de cohérence et smoke UI
npm run check      # syntaxe de tous les fichiers JavaScript
```

Commandes individuelles :

```bash
node test/model.test.js     # règles unitaires, portefeuille et invariants
node test/io.test.js        # round-trip, validation et échappement
node test/fixture.test.js   # moteur vs trois références indépendantes
node test/consistency.test.js # matrice de 36 scénarios single + portefeuille
node test/ui.smoke.js       # 8 onglets, saisies, persistance, import et exports
```

La CI GitHub Actions exécute `npm test` et `npm run check` sur chaque push et pull request.

## Structure

```text
index.html                 coquille accessible en français
styles.css                 UI sombre, responsive et impression
package.json               scripts de test et de vérification
.github/workflows/ci.yml   CI GitHub Actions
js/catalog.js              prix, drivers, lignes, composants et scénarios
js/fixtures.js             trois fixtures de validation indépendantes
js/model.js                moteur mensuel, TCO/NPV, sensibilités et portefeuille
js/io.js                   import validé, échappement et export complet
js/app.js                  contrôleur UI, persistance et exports
test/                      tests unitaires, fixtures, IO, cohérence et smoke UI
```

## Axes de décomposition

- **Comportement** : fixe vs variable.
- **Catégorie** : licence / crédits / stockage / run / one-time.
- **Composant** : l’un des 16 composants du baseline.
- **Économie unitaire** : par message, utilisateur, run, Go ou terminal.
- **Temps** : série mensuelle → totaux annuels → TCO nominal et actualisé.
- **Portefeuille** : coût direct par agent + coûts tenant communs ventilés.

## Limites permanentes

- « Présent dans la stack » n’implique pas « requis ».
- Les volumes et profils de tokens sont à mesurer sur le pilote.
- Le stockage Dataverse se mesure en base + log + fichiers.
- Les capacités incluses, le report prépayé et les tarifs différentiés restent à prouver contractuellement.
- La cible de savings est un objectif ; son attribution se valide avec Procurement / Finance.
