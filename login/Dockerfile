# SPDX-License-Identifier: EUPL-1.2
# The Society4 login: Keycloak with passkeys and the Society4 extension built in.
# Build from this folder:  docker build -t society4-login .

# Maven 3.9 with Java 21 (the version Keycloak 26 runs on). We build in one
# step and keep downloaded libraries in a build cache, instead of a separate
# "go-offline" step: that step needs Maven to look up the plugin by its short
# name, which failed on some machines ("No plugin found for prefix").
# Downloads come from Google's mirror of Maven Central (see maven-settings.xml),
# and are retried, because Maven Central answers busy networks with "429".
FROM maven:3.10.2-eclipse-temurin-27 AS extension
WORKDIR /src
COPY extension/maven-settings.xml extension/pom.xml ./
COPY extension/src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B --no-transfer-progress \
    -s maven-settings.xml \
    -Daether.connector.http.retryHandler.count=6 \
    -Daether.connector.http.retryHandler.interval=10000 \
    package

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
