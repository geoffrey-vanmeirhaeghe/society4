# SPDX-License-Identifier: EUPL-1.2
# The Society4 login: Keycloak with passkeys and the Society4 extension built in.
# Build from this folder:  docker build -t society4-login .

# Maven 3.9 with Java 21 (the version Keycloak 26 runs on). We build in one
# step and keep downloaded libraries in a build cache, instead of a separate
# "go-offline" step: that step needs Maven to look up the plugin by its short
# name, which failed on some machines ("No plugin found for prefix").
FROM maven:3.9-eclipse-temurin-21 AS extension
WORKDIR /src
COPY extension/pom.xml .
COPY extension/src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B --no-transfer-progress package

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
