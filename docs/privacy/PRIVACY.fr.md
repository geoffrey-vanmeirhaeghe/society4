# Norme de vie privée Society4

[Nederlands](PRIVACY.nl.md) · Français · [Deutsch](PRIVACY.de.md) · [English](PRIVACY.en.md)

Chaque app Society4 respecte ces règles. Elles s'appuient sur le RGPD. Les enfreindre a des conséquences, décrites dans la [charte, section 8](../charter/CHARTER.fr.md).

## 1. Les bases du RGPD

- **Ne collecter que le nécessaire** au fonctionnement de l'app.
- **Supprimer sur demande.** Quand une personne le demande, ses données sont supprimées de l'app.
- **Signaler une fuite dans les 72 heures** à l'équipe centrale et aux personnes concernées, ainsi qu'à l'autorité de protection des données quand le RGPD l'exige.
- **Chiffrer les données personnelles stockées**, et utiliser partout des connexions chiffrées (HTTPS).
- **Rien de personnel sur la blockchain.** Seules des empreintes (hashes) et des confirmations y sont inscrites.

## 2. Où vivent les données

- La région d'hébergement est un réglage de chaque instance Society4. **L'instance belge exige un hébergement dans l'UE** (ou soumis au RGPD). Les forks décident elles-mêmes.
- **Chaque app possède sa propre base de données.** Il n'y a pas de base centrale avec les données de tout le monde.

## 3. Statistiques d'usage

- Les statistiques ne servent qu'à **améliorer les apps**, jamais à un usage commercial.
- L'outil standard est **PostHog, hébergé dans l'UE ou auto-hébergé.**
- **Aucun outil publicitaire ou de pistage.**

## 4. Le compte Society4

La connexion centrale porte un profil de base : **nom, photo, langue et préférence de contact.** Les apps ne les reçoivent que quand la personne s'y connecte.

## 5. Partage entre apps

- Par défaut, les apps ne partagent pas de données.
- Un seul interrupteur, **« laisser les apps que j'utilise partager des données »**, permet aux apps où la personne est dans un cercle d'échanger **uniquement des types standard** : profil, planning, demandes et appartenance aux cercles.
- L'écran de consentement indique **exactement quels types** sont partagés.
- Une page d'aperçu montre chaque app qui y a accès, et la personne peut **se retirer app par app** à tout moment.

## 6. Événements partagés

Les apps écoutent un canal d'événements partagé et **doivent s'y conformer**. Par exemple, quand une personne est supprimée, chaque app supprime ses données.

*Les sections 5 et 6 seront construites avec les services partagés. D'ici là, les apps ne partagent rien.*
