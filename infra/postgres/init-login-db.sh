#!/bin/sh
# SPDX-License-Identifier: EUPL-1.2
# First start only: a separate database and user for the login (Keycloak).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE USER keycloak WITH PASSWORD '${LOGIN_DB_PASSWORD}';
CREATE DATABASE keycloak OWNER keycloak;
SQL
