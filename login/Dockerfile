# SPDX-License-Identifier: EUPL-1.2
# The Society4 login: Keycloak with passkeys and the Society4 extension built in.
# Build from this folder:  docker build -t society4-login .

FROM maven:3.10.0-eclipse-temurin-27 AS extension
WORKDIR /src
COPY extension/pom.xml .
RUN mvn -B -q dependency:go-offline
COPY extension/src ./src
RUN mvn -B -q package

FROM keycloak/keycloak:26.8.3 AS build
ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=true
COPY --from=extension /src/target/society4-login-extension.jar /opt/keycloak/providers/
RUN /opt/keycloak/bin/kc.sh build

FROM keycloak/keycloak:26.8.3
COPY --from=build /opt/keycloak/ /opt/keycloak/
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized"]
