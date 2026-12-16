// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import org.jboss.logging.Logger;
import org.keycloak.Config;
import org.keycloak.events.EventListenerProvider;
import org.keycloak.events.EventListenerProviderFactory;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;

/**
 * Settings (environment variables of the Keycloak container):
 * KC_SPI_EVENTS_LISTENER__SOCIETY4__URL and KC_SPI_EVENTS_LISTENER__SOCIETY4__SECRET.
 * Without a URL the listener does nothing, so a bare login still runs for local tests.
 */
public final class Society4EventListenerFactory implements EventListenerProviderFactory {
    public static final String ID = "society4";
    private static final Logger LOG = Logger.getLogger(Society4EventListenerFactory.class);
    private Webhook webhook;

    @Override
    public EventListenerProvider create(KeycloakSession session) {
        if (webhook == null) return NOOP;
        return new Society4EventListener(session, webhook);
    }

    @Override
    public void init(Config.Scope config) {
        String url = config.get("url");
        if (url == null || url.isBlank()) {
            LOG.warn("Society4 events: no backbone URL set, events are not sent");
            return;
        }
        webhook = new Webhook(url, config.get("secret"));
        LOG.infof("Society4 events go to %s", url);
    }

    @Override
    public void postInit(KeycloakSessionFactory factory) { }

    @Override
    public void close() { }

    @Override
    public String getId() {
        return ID;
    }

    private static final EventListenerProvider NOOP = new EventListenerProvider() {
        @Override
        public void onEvent(org.keycloak.events.Event event) { }

        @Override
        public void onEvent(org.keycloak.events.admin.AdminEvent event, boolean includeRepresentation) { }

        @Override
        public void close() { }
    };
}
