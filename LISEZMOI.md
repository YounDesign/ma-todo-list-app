# YounDesign PKM : app téléphone + Windows

```
 Téléphone (Android)  ┐
 Windows (Edge/Chrome)├──►  API Google Apps Script  ──►  ton Google Sheet  ◄──  app Streamlit (inchangée)
 n'importe quel PC    ┘           │                                                   
                                  ├──► Google Agenda (mêmes événements)
                                  └──► ntfy (rappels sur le téléphone)
```

Une seule app web (PWA) pour le téléphone et Windows. Tout passe par le même Google Sheet :
ce que tu coches sur le téléphone apparaît sur le PC et dans Streamlit.

**Contenu du dossier**
- `apps-script/` : l'API à coller dans Google Apps Script (`Code.gs` + `appsscript.json`)
- `pwa/` : l'application à mettre en ligne sur GitHub Pages
- `streamlit/todo.py` : ta version Streamlit corrigée (heure d'hiver, bug du formulaire, topic ntfy)

Compte 20 à 30 minutes pour l'installation, à faire une seule fois.

---

## Étape 1 : l'API (Google Apps Script)

1. Ouvre ton **Google Sheet** (celui utilisé par Streamlit).
2. Menu **Extensions → Apps Script**.
3. Remplace tout le contenu de `Code.gs` par celui du fichier `apps-script/Code.gs`.
4. Clique sur **⚙️ Paramètres du projet** (à gauche) et coche
   **« Afficher le fichier manifeste appsscript.json dans l'éditeur »**.
   Reviens dans l'éditeur (`< >`), ouvre `appsscript.json` et remplace son contenu par celui de `apps-script/appsscript.json`.
   *(Cela active Google Agenda avec les mêmes identifiants d'événements que Streamlit.)*
5. Toujours dans **⚙️ Paramètres du projet → Propriétés du script**, ajoute :

   | Propriété | Valeur |
   |---|---|
   | `APP_PASSWORD` | un mot de passe solide (au moins 12 caractères) |
   | `CALENDAR_ID` | le même que `calendar_id` dans tes Secrets Streamlit |
   | `RAPPEL_EMAIL` | *(facultatif)* ton adresse Gmail, pour recevoir aussi un e-mail de rappel |
   | `RAPPEL_MINUTES` | *(facultatif)* minutes d'avance pour la notification Agenda (0 par défaut = à l'heure) |
   | `NTFY_TOPIC` | *(facultatif, déconseillé)* ntfy.sh bloque souvent les envois venant de Google (quota partagé) |
   | `APP_URL` | *(après l'étape 2)* l'adresse de l'app, pour ouvrir l'app en touchant une notification |

6. Dans l'éditeur, choisis la fonction **`testerConfiguration`** dans la liste en haut, puis **Exécuter**.
   Google demande des autorisations : **Examiner les autorisations → ton compte → Paramètres avancés →
   Accéder à … (non sécurisé) → Autoriser**. C'est normal, c'est ton propre script.
   Le journal doit afficher « Agenda : OK » et tu dois recevoir une notification de test.
7. Pour les rappels automatiques : choisis **`installerRappels`** puis **Exécuter** (une seule fois).
   Toutes les 5 minutes, une notification ntfy part pour chaque tâche arrivée à échéance.
8. **Déployer → Nouveau déploiement** → type **Application Web** :
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
   
   → **Déployer**, puis copie l'**URL de l'application Web** (elle finit par `/exec`).
   Garde-la pour toi : c'est l'adresse de ton API (le mot de passe la protège en plus).

> ⚠️ Si tu modifies `Code.gs` plus tard : **Déployer → Gérer les déploiements → ✏️ → Version : Nouvelle version**.
> Sinon l'ancienne version reste en ligne. L'URL ne change pas.

---

## Étape 2 : mettre l'app en ligne (GitHub Pages, gratuit)

1. Sur github.com, crée un **nouveau dépôt public**, par exemple `youndesign-app`.
   *(Il ne contient aucun secret : l'adresse de l'API et le mot de passe sont saisis dans l'app.)*
2. **Add file → Upload files** et glisse **le contenu** du dossier `pwa/`
   (`index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest` et le dossier `icons`). → **Commit**.
3. **Settings → Pages** → Source : **Deploy from a branch** → Branch : **main**, dossier **/ (root)** → **Save**.
4. Après 1 à 2 minutes, l'app est en ligne sur : `https://TON-PSEUDO.github.io/youndesign-app/`

---

## Étape 3 : installer l'app

**Sur Windows (Edge ou Chrome)**
1. Ouvre l'adresse de l'app et connecte-toi (URL `/exec` de l'étape 1 + mot de passe).
2. Clique sur l'icône **« Installer l'application »** dans la barre d'adresse (ou menu **⋯ → Applications → Installer**).
3. L'app a sa propre fenêtre, son icône dans le menu Démarrer et peut être épinglée à la barre des tâches.

**Sur Android (Chrome)**
1. Sur le PC, dans l'app : **⚙︎ → Copier le lien d'installation**, puis envoie-le toi (mail, WhatsApp…).
   Le lien pré-remplit l'adresse de l'API, il ne reste qu'à taper le mot de passe.
2. Ouvre-le dans **Chrome** sur le téléphone, connecte-toi, puis **⋮ → Ajouter à l'écran d'accueil → Installer**.

**Tu veux un vrai fichier .apk ?** (facultatif)
Va sur **pwabuilder.com**, colle l'adresse de l'app → **Package for stores → Android → Download**.
Le zip contient un `.apk` installable directement (autorise « sources inconnues » sur le téléphone).
L'app installée via Chrome fait exactement la même chose, sans cette étape.

---

## Utilisation

- **Instantané** : l'app s'affiche tout de suite avec les dernières données, puis se met à jour en 1 à 2 secondes.
- **Fait / Demain 08h / +7j / +30j** : l'action s'applique immédiatement à l'écran et s'enregistre en arrière-plan.
  Après « Fait », un bouton **Annuler** apparaît pendant 5 secondes.
- **＋** : nouvelle saisie. Dossier et Titre proposent les valeurs existantes. Sans date, c'est une **Note**.
  Le brouillon est gardé si tu fermes la fenêtre.
- **✏️** : modifier ou **supprimer** un élément.
- **📷** : les photos ne se chargent que si tu les demandes, ce qui garde l'app rapide.
- **↻** : forcer la mise à jour. L'app se rafraîchit aussi toute seule quand tu reviens dessus.
- Mêmes règles que Streamlit : **Jour** = en retard + aujourd'hui, **Semaine** = 7 prochains jours,
  **Mois** = 31 prochains jours, ⚠️ compteur de reports, 🚨 alerte à partir de 5 reports.

---

## Streamlit (facultatif mais conseillé)

Remplace `todo.py` dans ton dépôt Streamlit par `streamlit/todo.py`. Il corrige :
- l'heure (+2 h fixe → vraie heure de Paris, été comme hiver) ;
- le plantage du formulaire quand un message d'erreur s'affiche ;
- le topic ntfy écrit en clair dans le code (mets le nouveau dans **Secrets → `ntfy_topic`**).

**À savoir :** Streamlit réécrit tout le Sheet à chaque enregistrement. Si tu modifies le même élément
au même moment sur le téléphone et dans Streamlit, la dernière écriture l'emporte. En usage normal, ça n'arrive pas.

---

## En cas de souci

| Message | Solution |
|---|---|
| « Réponse inattendue de l'API » | Vérifie l'URL (elle doit finir par `/exec`) et que l'accès est sur **Tout le monde** |
| « Mot de passe incorrect » | Vérifie `APP_PASSWORD` dans les propriétés du script |
| L'Agenda ne se met pas à jour | Relance `testerConfiguration` et lis le journal. Vérifie `CALENDAR_ID` |
| Pas de notifications | Vérifie que tu es abonné au même topic dans l'app ntfy et que `installerRappels` a été exécuté |
| L'app ne prend pas une mise à jour | **⚙︎ → Forcer la mise à jour de l'app** |
