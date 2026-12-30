# Audora

**Ta musique, à la façon de YouTube Music, sur ton PC Windows et ton téléphone Android.**
Cherche sur YouTube, télécharge en MP3, écoute ta bibliothèque, emporte-la sur ton téléphone et
partage-la avec tes amis. Gratuit, sans compte, sans publicité.

[![Dernière version](https://img.shields.io/github/v/release/MisterTyope/Audora?label=version)](../../releases/latest)
[![Licence PC : MIT](https://img.shields.io/badge/licence%20PC-MIT-blue)](LICENSE)
[![Licence Android : GPL v3](https://img.shields.io/badge/licence%20Android-GPL%20v3-blue)](android/LICENSE)

**[Télécharger Audora](../../releases/latest)** · [Installer](#installer-sur-pc) ·
[Téléphone](#installer-sur-le-téléphone) · [Vie privée](#vie-privée) · [Limites connues](#limites-connues)

---

## Ce que fait Audora

### Télécharger
- **Recherche YouTube intégrée**, avec un aperçu de 30 secondes avant de télécharger.
- **MP3 en qualité maximale** ou **vidéo** (de la meilleure qualité à 360p), titre par titre ou playlist entière.
- **« Seulement la musique »** : les blancs et les passages parlés des clips sont coupés automatiquement.
- **Pochette, artiste, genre et année** retrouvés tout seuls ; rangement par artiste. Pochette introuvable ?
  La page **Pochettes manquantes** t'en propose plusieurs (Deezer, iTunes) : clique sur la bonne.
- Une extension pour navigateur envoie la vidéo en cours de lecture vers Audora en un clic.
- **Ta découverte de la semaine** : chaque lundi, 10 titres d'artistes proches de ce que tu écoutes, à
  parcourir en cartes : l'extrait de 30 s démarre tout seul, glisse à droite pour garder (téléchargé), à
  gauche pour passer. Aussi après un téléchargement et sur chaque page d'artiste (« Découvrir des titres
  comme… », de la même époque si possible). Erreur de manip ? **Annuler** ramène la carte, et la liste
  **Titres refusés** permet de les réécouter ou de les remettre. Rien ne se télécharge sans ton accord.

### Écouter
- Bibliothèque par **titres, artistes, albums, vidéos** et **playlists** (glisser-déposer pour les ordonner).
- **Tes mix**, renouvelés chaque jour : Mix du jour, Jamais écoutés, Ajoutés ce mois-ci, Tes 50 préférés
  de l'année, Pépites oubliées. **Radio** à partir d'un titre, **paroles synchronisées** (recalables à la demi-seconde).
- **Volume égalisé** entre les morceaux, **fondu enchaîné**, **mode Spatial**.
- **Mini-lecteur flottant**, commandes depuis la barre des tâches et les touches multimédia, **minuterie de sommeil**.
- **Voir le clip** 🎥 du titre en cours (PC, en streaming depuis YouTube, rien n'est téléchargé) : à la fin du clip, la musique suivante enchaîne.
- Thèmes au choix, dont **Caméléon** qui prend la couleur de la pochette en cours.

### Sur le téléphone
- Ta musique **hors ligne**, synchronisée par le Wi-Fi de la maison (connexion chiffrée).
- **Cherche et télécharge directement sur le téléphone**, même au travail ou dans le métro :
  de retour à la maison, le PC remplace ces titres par sa version en qualité maximale.
- Lecture écran éteint, commandes sur l'écran verrouillé, minuterie de sommeil, **sonneries** à partir d'un extrait.
- **Widget** pour l'écran d'accueil (titre en cours, précédent, lecture, suivant).
- **Android Auto** : ta musique dans la voiture (Tout en aléatoire, ajoutés récemment, les plus écoutés,
  playlists, et « joue … sur Audora » à la voix). Audora ne venant pas du Play Store, active d'abord
  *Sources inconnues* dans les paramètres pour les développeurs d'Android Auto.

### Avec tes amis
- **Envoie une musique** à un ami : il écoute un extrait, la télécharge et te dit s'il aime ❤️ ou pas 👎.
- **Écoutez ensemble**, chacun chez soi : celui qui lance la séance choisit la musique, les autres
  l'entendent au même moment, avec des réactions 🔥 😂 😍 en direct.
- **Envoie ton récap de l'année** à un ami : il le regarde en story, comme le sien.
- Sur PC comme sur téléphone, entre les deux, avec notifications instantanées sur le téléphone.

### Tes statistiques
- **Temps d'écoute**, titres, artistes, albums et genres préférés, sur 7 jours, 30 jours, l'année ou depuis toujours.
- **Tes habitudes** : heures et jours préférés, séries de jours d'écoute, découvertes, téléchargements par mois.
- **Où tu écoutes** : PC ou téléphone, et sur quelles enceintes ou casques Bluetooth.
- **Ton récap de l'année** en story, du 15 décembre au 15 janvier, avec une carte image à partager.
- Les mêmes chiffres sur le PC et le téléphone ; tout est calculé chez toi, rien ne part sur internet.

### Et aussi
- **Mises à jour automatiques**, installées quand tu n'utilises pas Audora (désactivable).
- **Déplacer** le dossier des musiques ou des vidéos ailleurs, même sur un autre disque :
  écoutes, playlists et téléphone suivent.
- **Barre de gauche personnalisable** : ordre et éléments affichés.

---

## Installer sur PC

1. Télécharge **`Audora-Setup-x.y.z.exe`** dans les [versions publiées](../../releases/latest) et lance-le.
2. Laisse **ffmpeg** et **Node.js** cochés : ils servent au MP3, à la découpe des blancs et aux formats
   de YouTube (ils sont décochés d'office s'ils sont déjà installés sur ton PC).
3. C'est tout : Audora se lance, et se mettra ensuite à jour tout seul.

**Configuration :** Windows 10 (version 1809 ou plus récente) ou Windows 11, 64 bits, 4 Go de RAM
(8 Go conseillés), environ 400 Mo d'espace disque. L'installateur ajoute WebView2, le composant
d'affichage de Microsoft, s'il manque. Pas besoin d'être administrateur.

### Si Windows bloque l'installation

Audora n'est pas signé numériquement (un certificat coûte de l'argent chaque année), donc :

- **« Windows a protégé votre ordinateur »** (écran bleu) : clique sur **Informations complémentaires**,
  puis **Exécuter quand même**.
- **« Une stratégie de contrôle d'application a bloqué ce fichier »**, sans bouton pour passer outre :
  c'est le *Contrôle intelligent des applications* de Windows 11, activé sur certains PC neufs. Tu
  peux voir son état dans *Sécurité Windows › Contrôle des applications et du navigateur*. Évite de le
  désactiver (sur beaucoup de PC, on ne peut plus le réactiver ensuite) et
  [signale-le](../../issues) : c'est ce qui décidera de signer Audora.
- **Ton navigateur** dit que le fichier « n'est pas couramment téléchargé » : choisis **Conserver**.

## Installer sur le téléphone

1. Sur le PC, ouvre la page **Téléphone** d'Audora et active la synchronisation.
2. Sur le téléphone, connecté au même Wi-Fi, ouvre l'adresse affichée (ou télécharge **`Audora.apk`**
   dans les [versions publiées](../../releases/latest)) et installe l'appli. Android demande d'autoriser
   l'installation depuis ton navigateur ; Play Protect peut afficher un avertissement : *Installer quand même*.
3. Ouvre Audora sur le téléphone et saisis le **code à 6 chiffres** affiché sur le PC.

**Configuration :** Android 8 ou plus récent. L'appli marche aussi sans PC (recherche, téléchargement,
amis), mais c'est le PC qui fournit la qualité maximale, les paroles et la bibliothèque complète.

> Sur les téléphones **Xiaomi, Huawei, Samsung, Oppo…**, autorise Audora à fonctionner en arrière-plan
> (l'appli t'indique le réglage exact pour ta marque), sinon la synchro et les notifications sont retardées.

---

## Vie privée

Audora n'a **ni compte, ni publicité, ni statistiques**. Ta bibliothèque, tes réglages et tes écoutes
restent sur ton PC (`%LOCALAPPDATA%\Audora`) et sur ton téléphone. Audora ne contacte que :

| Service | Pour quoi | Ce qui est envoyé |
|---|---|---|
| YouTube | recherche, aperçus, téléchargements | ce que tu cherches et télécharges |
| [LRCLIB](https://lrclib.net) | paroles | artiste, titre, durée |
| Deezer | pochettes, genres, années, suggestions | artiste, titre |
| [SponsorBlock](https://sponsor.ajay.app) | passages parlés à couper | identifiant de la vidéo |
| GitHub | nouvelles versions d'Audora | rien de personnel |
| [ntfy.sh](https://ntfy.sh) | onglet Amis uniquement | messages **chiffrés** (illisibles pour ntfy.sh) |

Entre amis ne passent que des références YouTube, jamais de fichiers de musique. Chaque amitié et chaque
séance d'écoute a sa propre clé de chiffrement. La synchro avec le téléphone reste dans ton Wi-Fi.

## Limites connues

- **Amis** : le relais gratuit ntfy.sh accepte 250 messages par jour et par connexion internet, et les
  garde 12 heures. Un ami dont Audora reste éteint plus longtemps rate ce que tu lui as envoyé entre-temps.
  Les codes d'ami et les invitations aux séances expirent après 15 minutes. Pendant une séance, l'hôte
  attend 3 secondes entre deux lecture/pause et 30 secondes entre deux déplacements dans le morceau.
- **Séances d'écoute** : un ami qui n'a pas le titre l'écoute depuis YouTube, souvent en qualité réduite.
- **YouTube** change régulièrement : Audora met son moteur de téléchargement à jour tout seul sur PC ;
  sur le téléphone, il faut parfois attendre une nouvelle version de l'appli.
- **Windows « N »** (sans lecteur multimédia) : installe le *Media Feature Pack* pour lire les vidéos et
  certains aperçus.

---

## Construire depuis les sources

Prérequis : Windows, **Python 3.12**, [Inno Setup 6](https://jrsoftware.org/isinfo.php), ffmpeg et
Node.js installés (ils sont copiés dans l'installateur). Pour l'appli téléphone : un JDK 17 et le SDK
Android en ligne de commande (dans `%LOCALAPPDATA%\Audora-build`, ou via `JAVA_HOME` et
`ANDROID_SDK_ROOT`), sans Android Studio ni Gradle.

```bat
pip install -r requirements.txt
build.bat
```

`build.bat` construit l'appli Android (`dist\Audora.apk`), Audora pour Windows (`dist\Audora\Audora.exe`)
puis l'installateur (`dist\Audora-Setup-x.y.z.exe` et son empreinte `.sha256`). La clé de signature
Android (`android\audora.keystore`) et son mot de passe (variable `AUDORA_KEYSTORE_PASS` ou fichier
`android\keystore-pass.txt`) ne sont pas publiés.

- **Tests :** `tests.bat` (Python et JavaScript ; ils ne touchent jamais à tes vraies données).
- **Copie de test isolée :** `python devtools/test_instance.py` lance Audora sur une copie de ta
  bibliothèque, avec ses propres données (voir [`devtools/README.md`](devtools/README.md)).

## Licences

Code d'Audora : licence MIT (voir [`LICENSE`](LICENSE)), sauf l'appli Android (`android/`) : licence
GPL v3 (voir [`android/LICENSE`](android/LICENSE)), car elle intègre
[NewPipe Extractor](https://github.com/TeamNewPipe/NewPipeExtractor) (GPL v3, avec jsoup, Rhino,
nanojson et protobuf-javalite). Son code source est celui de ce dépôt.

L'installateur embarque des logiciels tiers : [ffmpeg](https://ffmpeg.org) (GPL, source :
https://www.gyan.dev/ffmpeg/builds/ et https://github.com/FFmpeg/FFmpeg), [Node.js](https://nodejs.org)
(MIT), [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense), [pywebview](https://github.com/r0x0r/pywebview)
(BSD), et le programme d'installation de [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)
de Microsoft. Paroles : [LRCLIB](https://lrclib.net) ; genres, années et pochettes : Deezer ; passages
parlés : [SponsorBlock](https://sponsor.ajay.app) ; relais des amis : [ntfy.sh](https://ntfy.sh).

## Usage responsable

Utilise Audora dans le respect des conditions d'utilisation de YouTube et des droits des artistes :
télécharge pour ton usage personnel, et soutiens les artistes que tu aimes.
