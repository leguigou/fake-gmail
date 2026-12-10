# Fake Gmail

Boîte de réception fictive pour le cinéma (décor de tournage). L'interface reproduit l'application Gmail
mobile (thème clair, français) : liste des messages, vue de lecture, tiroir latéral,
et un écran de rédaction qui permet de créer un message avec expéditeur, destinataire,
objet, corps, libellé et date d'envoi.

Les messages dont la date d'envoi est dans le futur n'apparaissent pas dans la boîte
de réception : ils restent dans **Planifiés** jusqu'à l'heure prévue.

## Stack

- Node.js 24, aucune dépendance npm (`node:http` + `node:sqlite`)
- SQLite dans un volume Docker (`/data/mail.db`)
- Front statique en HTML/CSS/JS, mobile-first (430 px max)

## Lancer en local

Copie `.env.example` dans `.env` et renseigne `ACCESS_PIN` avec un code de 4 à 8 chiffres.
Ouvre l’application et saisis ce code. La session dure 10 jours à compter de la connexion.
Redémarre le serveur après un changement de code pour l’appliquer et invalider les sessions précédentes.
Après trois codes PIN incorrects consécutifs, l’adresse IP perd définitivement l’accès à la
boîte, y compris avec une session ouverte. Les erreurs et les blocages sont enregistrés en SQLite.

```bash
PORT=3000 DATA_DIR=./data node server.js
# http://localhost:3000
```

La base est créée au premier démarrage et peuplée de quelques messages d'exemple.
Supprimer `data/mail.db` repart d'une base vide (et la repeuple).

## Données

Table `emails` :

| colonne | rôle |
| --- | --- |
| `sender_name`, `sender_email` | expéditeur affiché |
| `recipient` | destinataire |
| `subject`, `body` | contenu (le corps est du texte brut) |
| `label` | libellé affiché en pastille |
| `folder` | `inbox` ou `trash` |
| `scheduled_at` | date d'arrivée (ISO 8601, UTC) |
| `is_read`, `is_starred`, `verified` | états |

## API

| méthode | route | rôle |
| --- | --- | --- |
| `GET` | `/api/state?view=inbox\|scheduled\|starred\|trash\|all` | liste + compteurs |
| `GET` | `/api/emails/:id` | contenu d'un message (le marque comme lu) |
| `POST` | `/api/emails` | création (`sender_name`, `subject` obligatoires) |
| `PATCH` | `/api/emails/:id` | `is_read`, `is_starred`, `folder`, `scheduled_at` |
| `DELETE` | `/api/emails/:id` | corbeille (`?hard=1` pour supprimer) |

## Déploiement

Renseigne `ACCESS_PIN` dans les variables du projet Dokploy ou dans le fichier `.env` à côté de `docker-compose.yml`.
Le cookie de production utilise HTTPS.

Sur Dokploy, renseigne aussi `ACCESS_TRUSTED_PROXIES` avec l’adresse interne de Traefik
ou une plage CIDR réservée aux proxys de confiance. Sépare plusieurs adresses ou plages
par des virgules. Cela permet d’appliquer le blocage à l’adresse du visiteur transmise
par le proxy. Lors d’un accès direct, laisse cette variable vide.

```bash
docker compose up -d --build
```

L'app écoute sur le port 3000. En production, le routage du domaine et le certificat
sont gérés par la plateforme (Dokploy + Traefik) ; le volume `cinemail_data` conserve
la base entre les déploiements.

Un push (ou une fusion) sur `main` déclenche automatiquement un redéploiement via le
webhook configuré dans les réglages du dépôt.
