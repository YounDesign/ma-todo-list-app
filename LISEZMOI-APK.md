# YouNote : fabriquer l'APK avec GitHub

Ce dépôt compile ton app (`pwa/`) en vrai fichier **.apk** Android grâce à GitHub Actions (gratuit).
Rien à installer sur ton PC.

## Mise en place (une seule fois)

1. Sur github.com, crée un **nouveau dépôt** (public ou privé).
2. Envoie **tout le contenu de ce dossier** dans le dépôt, **y compris le dossier caché `.github`**.
   - Le plus simple : **GitHub Desktop** (glisse le dossier, Commit, Push).
   - Avec le site web, « Upload files » ne prend pas toujours les dossiers cachés : vérifie que
     `.github/workflows/build-apk.yml` apparaît bien dans le dépôt, sinon crée-le à la main
     (Add file → Create new file → nom : `.github/workflows/build-apk.yml`, colle le contenu).
3. Onglet **Actions** → si GitHub demande d'activer les workflows, accepte.
4. Le build démarre tout seul au premier envoi. Sinon : **Actions → Build APK → Run workflow**.
5. Compte 5 à 8 minutes. Quand c'est vert ✅ :
   - Onglet **Releases** (colonne de droite de la page du dépôt) → télécharge **YouNote.apk**.

## Installer sur le téléphone

1. Ouvre la page **Releases** de ton dépôt depuis le téléphone, télécharge `YouNote.apk`.
2. Ouvre le fichier. Android demande d'autoriser l'installation depuis ce navigateur : accepte.
3. Lance **YouNote**, entre l'URL `/exec` de ton Apps Script + le mot de passe.

Lien qui pointe toujours vers la dernière version :
`https://github.com/TON-PSEUDO/TON-DEPOT/releases/latest/download/YouNote.apk`
(ne marche que si le dépôt est **public**).

## Mettre à jour l'app

Modifie un fichier dans `pwa/` et envoie-le sur `main` : un nouvel APK est compilé et publié.
Installe-le par-dessus l'ancien (les données et la connexion sont conservées, la clé de signature est fixe).

## Notes

- L'APK n'utilise pas le service worker : les fichiers sont déjà dans l'app, elle s'ouvre donc instantanément
  et hors connexion. Les données, elles, viennent toujours de ton Google Sheet.
- La clé de signature n'est pas dans le dépôt (voir « Clé de signature » plus bas).
- Tu peux continuer à héberger `pwa/` sur GitHub Pages en parallèle (Settings → Pages) : l'URL sera `.../pwa/`
  si tu publies depuis la racine, ou garde ton ancien dépôt Pages tel quel.

## Liste long terme et notifications (v2)

- **📋 Long terme** (sur une carte datée) : enlève la date et l'heure, la tâche passe dans l'onglet **Long terme**
  et disparaît de l'Agenda. **Annuler** reste possible 5 secondes. Dans le formulaire : « Retirer la date ».
- **Onglet Liste** : tes éléments sans date, par dossier. **📅 Demain / +7j** les replanifie en un geste.
- **⚙︎ → Notifications** (APK uniquement) : rappel de **revue de la liste** (tous les jours, 3 jours, semaine,
  2 semaines, mois + date/heure du prochain rappel) et, en option, rappel des tâches à l'échéance.
  Ce sont des notifications locales : pas de serveur, elles partent même app fermée.
  Toucher la notification ouvre l'app sur l'onglet concerné. Le bouton « Tester » vérifie que tout marche.
- Aucune modification d'Apps Script ni de Streamlit n'est nécessaire.

## Long terme + Notes du jour (v3)

**⚠️ À faire une fois : mettre à jour Apps Script** (deux colonnes `liste` et `cree_le` sont ajoutées au Sheet toutes seules).
Remplace `Code.gs` par `apps-script/Code.gs`, puis **Déployer → Gérer les déploiements → ✏️ → Version : Nouvelle version → Déployer**.

- Onglet **Long terme** : les tâches non faites que tu mets de côté (bouton **📋 Long terme**). Le rappel de revue (⚙︎) porte sur cet onglet.
- Onglet **Notes** : les notes sans date, comme avant.
- Dernier onglet **Notes du jour** : barre de saisie rapide en haut. Une note par ligne, rien à remplir d'autre.
  À l'heure du ménage (20:00 par défaut, réglable dans ⚙︎), une **bulle orange** apparaît sur l'onglet et,
  dans l'APK, une **notification** est envoyée. Pour chaque note : 📅 planifier, 📋 long terme, 📝 garder, ✓ fait ou 🗑️.
  Les notes oubliées d'un jour précédent gardent la bulle allumée.

## Journal du soir, e-mails, hors connexion (v4)

**⚠️ Mets à jour Apps Script** (nouveau `Code.gs`, puis Déployer → Gérer les déploiements → ✏️ → Nouvelle version).
Deux onglets sont créés tout seuls dans ton Sheet : **Journal** et **Mails**.

- **🌙 Journal** : tous les soirs, humeur, énergie et lever en émojis, heures de coucher (prévue / réelle), réveil sonné
  et sortie du lit, plus un commentaire. L'heure du rappel se règle dans ⚙︎ (21:00 par défaut) : bulle sur l'onglet
  et notification (APK) tant que la journée n'est pas remplie. Touche un jour de l'historique pour le corriger.
  Les heures de coucher / réveil / sortie concernent la **nuit dernière et ce matin**.
- **✉️ E-mails** : bouton ✉️ sur chaque carte, avec des modèles préenregistrés (⚙︎ → Mes modèles d'e-mails).
  Variables : `{titre}` `{contenu}` `{dossier}` `{date}`. Destinataire « moi » = ton adresse (propriété `RAPPEL_EMAIL`,
  sinon l'adresse du compte Google). Pour écrire à quelqu'un d'autre, ajoute son adresse dans la propriété `MAIL_ALLOWED`.
- **📴 Hors connexion** : chaque modification est gardée sur l'appareil puis envoyée dès que le réseau revient
  (bandeau « ⏳ N modifications en attente »). Un envoi coupé en plein milieu n'est jamais fait en double.

## v5

- Ordre des onglets : Notes du jour, Jour, Semaine, Journal, Notes, Mois, Thèmes, Long terme, Archive.
  Sur grand écran (bureau), l'app s'ouvre sur « Notes du jour ». Une notification ouvre l'onglet concerné.
- Journal : 3 critères en plus (stress, précipitation, charge de travail), colorés à l'envers (vert = calme).
- Si Apps Script n'est pas à jour, un bandeau orange le dit, et **tes modifications restent en attente** (rien n'est jeté).
- E-mails : ⚙︎ → « 📨 Envoyer un e-mail de test », ou exécute `testerMail` dans l'éditeur Apps Script
  (le journal affiche l'adresse utilisée). Pas de message : regarde les Spams et la propriété `RAPPEL_EMAIL`.

## v6

- **Report** : boutons « Dans N heures », « Ce soir à HH:MM », « Demain 08h », « +1 jour (même heure) », « +7j », « +30j ».
  Tu choisis lesquels afficher, N et l'heure du soir dans ⚙︎ → Affichage et boutons.
- **Photo dans les e-mails** : la photo de la note est jointe (case « Joindre la photo » dans chaque modèle).
- **Photos** : ⚙︎ → « Charger les photos automatiquement ».
- **Journal** : « Endormissement » remplace « Coucher réel ». **Check-up du matin** : notification (⚙︎, 07:30 par défaut)
  qui ouvre un petit formulaire : heure de réveil, mauvais rêve, panique. Ces infos rejoignent le journal du jour.
- Onglet d'ouverture paramétrable (⚙︎).
- ⚠️ Nouvelle version d'Apps Script à déployer (`VERSION = 6`) : sans elle, l'app affiche un bandeau orange.

## v7 : modules activables

⚙︎ → **🧩 Modules** : chaque fonction s'active ou se désactive (onglets, boutons et notifications suivent).
Accueil (désactivé par défaut), Notes du jour, Journal, Tendances, Long terme, Récurrence, E-mails, Recherche partout, Mise en page PC, Raccourcis clavier.

- **🏠 Accueil** : compteurs (retard, aujourd'hui, notes à trier, long terme, journal, check-up) et les tâches du jour.
- **🔁 Récurrence** : « Répéter » dans le formulaire (jours, jours ouvrés, semaine, 2 semaines, mois, année).
  Quand tu cliques « Fait » dans l'app, la prochaine occurrence est créée (jamais dans le passé).
  Terminer une tâche depuis Streamlit ne recrée pas la suivante.
- **🔎 Tendances** (Journal, dès 7 jours) : sommeil ≥ 7h vs plus court, endormissement tardif vs lever,
  mauvais rêves vs humeur, panique vs stress, charge de travail vs stress, meilleur et plus dur jour de la semaine.
- **🔍 Recherche partout** : cherche dans tous les onglets, archives comprises ; `photo: mot` ne garde que les notes avec photo.
- **🖥️ PC** : menu à gauche, cartes plus larges. **⌨️ Raccourcis** : N nouvelle · Q note rapide · / chercher · J journal · R actualiser · 1-9 onglets · ? aide.
- **📬 Récap e-mail** (⚙︎, côté Apps Script) : un seul e-mail de synthèse (compteurs + quelques titres), matin et/ou soir à l'heure choisie.
  Bouton « Envoyer un récap maintenant » pour essayer. Si Google demande une autorisation, exécute `installerRappels` dans l'éditeur.
- **💾 Sauvegarde** : chaque dimanche, copie des onglets de données dans des onglets masqués « 💾 AAAA-MM-JJ … » (4 copies gardées).
  À essayer tout de suite : exécute `testerSauvegarde` dans l'éditeur.
- **Android** : maintien long sur l'icône = raccourcis (Note rapide, Journal, Check-up matin) ; widget « Note rapide / Journal »
  à ajouter depuis les widgets de l'écran d'accueil (à retirer de la même façon). Ils ouvrent l'app directement sur la bonne action.
- ⚠️ Apps Script : nouvelle version à déployer (`VERSION = 7`).

## v8

- **ntfy supprimé** (Apps Script, Streamlit, documentation). Le déclencheur « toutes les 5 minutes » et les e-mails « un par tâche » disparaissent aussi.
  Pour nettoyer l'ancien déclencheur : exécute `installerRappels` une fois dans l'éditeur (ou laisse-le se retirer tout seul).
- **Sauvegarde du fichier entier** : copie complète du Sheet dans le dossier Drive « YouNote sauvegardes »,
  **4 copies maximum** (la plus ancienne part à la corbeille). Chaque jour ou chaque semaine, en Google Sheet ou en Excel (.xlsx).
  ⚙︎ → « Sauvegarder maintenant » pour essayer. Première fois : exécute `testerSauvegarde` dans l'éditeur Apps Script.
- **⭐ Épinglés** : bouton ☆ sur chaque carte, onglet dédié (module activable).
- **Version navigateur / PC** : le workflow la publie maintenant sur GitHub Pages (Settings → Pages → Source : GitHub Actions).
  Le service worker prend toujours la dernière version dès qu'il y a du réseau. ⚙︎ affiche le numéro de version de l'app.

## Installer l'application

**Windows (Edge ou Chrome)** : ouvre l'adresse du site (Settings → Pages), connecte-toi (URL `/exec` + mot de passe),
puis icône « Installer l'application » dans la barre d'adresse (ou ⋯ → Applications → Installer ce site comme application).

**Android (APK)** : sur le téléphone, ouvre l'onglet **Releases** du dépôt, télécharge `YouNote.apk`, ouvre-le et autorise
l'installation depuis ce navigateur. Lance l'app, connecte-toi. Widget : appui long sur l'écran d'accueil → Widgets → YouNote.

## Clé de signature (mise à jour sans désinstaller)

La clé n'est PAS dans le dépôt : elle vient des Secrets GitHub `KEYSTORE_BASE64` et `KEYSTORE_PASSWORD`
(Settings → Secrets and variables → Actions). Sans eux, le build crée une clé jetable (l'APK s'installe, mais
chaque nouvelle version demande de désinstaller l'ancienne). Après un changement de clé, désinstalle l'ancienne app une fois.

## Nom de l'app : YouNote

Renommée partout (app, APK `YouNote.apk`, e-mails, notifications, dossier Drive « YouNote sauvegardes »).
Le dossier de sauvegardes existant « YounDesign sauvegardes » est renommé automatiquement à la prochaine sauvegarde.
Identifiant Android : `fr.younote.app` : c'est une **nouvelle app** pour Android (désinstalle l'ancienne « YounDesign »).

## v9

- **📅 Agenda** : bouton dans la barre du haut (ouvre Google Agenda sur la journée) et sur chaque tâche (ouvre son événement).
  Sur Android, le lien s'ouvre dans l'app Google Agenda si elle est installée (même compte = même agenda que ton téléphone).
- **↕️ Réordonner** : appui long (0,5 s) sur une tâche, puis glisse-la sur une autre tâche **de même date et même heure**
  (seulement celles-là), relâche. L'ordre est enregistré (colonne `ordre`) et gardé partout.
- **Nouveaux reports** : Aujourd'hui (heure du matin), Aujourd'hui (heure de midi), Lundi prochain (matin), Vendredi (midi, week-end).
  Les heures « matin » (08:00) et « midi » (13:00) se règlent dans ⚙︎ ; chaque bouton s'active ou se désactive.
- **🏖️ Vacances** : case « Jour de vacances » dans le journal + bouton « Vacances… » pour marquer ou retirer une période.
  Les moyennes et tendances se filtrent : Tous / Hors vacances / Vacances, et une comparaison vacances vs hors vacances est ajoutée.
- ⚠️ Apps Script : nouvelle version à déployer (`VERSION = 9`). Les colonnes `ordre` et `vacances` se créent toutes seules.

## v10

- **⏰ Pas de réveil** : case dans le journal du soir et du matin. L'heure de réveil sonné est alors vidée ;
  l'historique affiche « pas de réveil », et les Tendances comparent les jours sans réveil et avec réveil.
- **Journal du matin complet** : coucher prévu, endormissement, réveil sonné, réveillé à, sorti du lit, mauvais rêve, panique.
  Tout reste modifiable le soir ; c'est la même ligne du journal.
- **Rappels du matin et du soir** : ils partent à l'heure prévue même si tu as commencé à remplir (ils s'arrêtent seulement quand
  tout est rempli : 6 critères le soir ; réveillé à + réveil ou « pas de réveil » + rêve + panique le matin).
  Ils sont persistants (canal « importance haute », ils restent affichés tant que tu ne les touches pas) et disparaissent quand tout est rempli.
  Deux options dans ⚙︎ → Notifications : « persistants » et « arrêter quand tout est rempli ».
  Pour des heures exactes sur Android 12+, autorise « Alarmes et rappels » pour YouNote dans les réglages du téléphone.
- ⚠️ Apps Script : nouvelle version à déployer (`VERSION = 10`) ; la colonne `sans_reveil` se crée toute seule.

## v11

- **Boutons dans les notifications** (rappels du soir, du matin et ménage) : « Plus tard (N min) » re-sonne dans N minutes
  (10 min à 2 h, réglable dans ⚙︎) ; « Ouvrir le journal » / « Ouvrir le check-up » / « Faire le ménage » ouvre directement le bon formulaire.
  Android lance l'app quand on touche un bouton : pour « Plus tard », l'app repart aussitôt en arrière-plan (un bref éclair est normal).
  Terminer le journal annule aussi les « Plus tard » en attente.
- **Partager vers YouNote** (Android) : dans le menu Partager de n'importe quelle app (navigateur, messages, galerie…),
  choisis YouNote : une **note du jour** est créée (titre « Divers », le texte ou le lien dans le contenu, la photo jointe si c'est une image).
  Si tu n'es pas connecté, l'import se fait après la connexion. Module désactivable dans ⚙︎ → Modules.
  La PWA installée depuis Chrome reçoit aussi les partages de texte et de liens.
- Build : le package Java est lu dans le projet Android généré (plus de supposition), MainActivity est remplacée
  par une version qui enregistre le plugin de partage (`android-extras/`).

## v12

- **🧭 Revue guidée de la semaine** : un assistant, un élément à la fois, en 3 étapes : retards, notes du jour à trier, liste long terme.
  Boutons : Fait, Demain, Lundi, +7 jours, Long terme, Garder en notes, Supprimer, Passer. Un résumé à la fin.
  Où la lancer : onglet Long terme, tuile de l'Accueil, ⚙︎, touche V au clavier, lien `younote://review`.
  Rappel hebdomadaire optionnel (⚙︎ → Notifications : jour et heure, par défaut dimanche 18:00) avec les boutons « Plus tard » et « Faire la revue ».
- **☑️ Cases à cocher dans les notes** : une ligne `- [ ] lait` devient une case à cocher dans la carte (progression ☑ 1/3).
  Dans le formulaire : bouton « ☑️ Case à cocher » (ligne ou lignes sélectionnées), et la touche Entrée enchaîne une nouvelle case
  (Entrée sur une case vide termine la liste). Les cases cochées sont enregistrées tout de suite. Dans les e-mails et notifications : « ☐ lait / ☑ pain ».
- Deux modules à activer ou désactiver dans ⚙︎ → Modules. Aucune mise à jour d'Apps Script n'est nécessaire.
