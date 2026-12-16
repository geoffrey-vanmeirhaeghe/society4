// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jboss.logging.Logger;
import org.keycloak.events.Details;
import org.keycloak.events.Event;
import org.keycloak.events.EventListenerProvider;
import org.keycloak.events.EventType;
import org.keycloak.events.admin.AdminEvent;
import org.keycloak.events.admin.OperationType;
import org.keycloak.events.admin.ResourceType;
import org.keycloak.models.AbstractKeycloakTransaction;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;
import org.keycloak.models.credential.WebAuthnCredentialModel;

/**
 * Tells the Society4 backbone about the few login events it needs:
 *
 * <ul>
 *   <li>{@code person.registered}: a new person signed up (the backbone prepares their identity);</li>
 *   <li>{@code passkey.added}: a passkey was added; carries its public key (x, y) so the backbone can
 *       create or update the person's hidden wallet on Gnosis;</li>
 *   <li>{@code person.deleted}: the person deleted their account, or an admin removed it (apps then
 *       remove what they hold about them).</li>
 * </ul>
 *
 * Nothing secret is sent: only the person id, the email when they register, and public keys.
 * Messages go out only after the login database has saved the change.
 */
public final class Society4EventListener implements EventListenerProvider {
    private static final Logger LOG = Logger.getLogger(Society4EventListener.class);
    static final String PASSKEY_TYPE = WebAuthnCredentialModel.TYPE_PASSWORDLESS;

    private final KeycloakSession session;
    private final Webhook webhook;
    private final List<String> pending = new ArrayList<>();
    private boolean enlisted;

    Society4EventListener(KeycloakSession session, Webhook webhook) {
        this.session = session;
        this.webhook = webhook;
    }

    @Override
    public void onEvent(Event event) {
        if (event.getUserId() == null) return;
        EventType type = event.getType();
        Map<String, String> details = Optional.ofNullable(event.getDetails()).orElse(Map.of());
        switch (type) {
            case REGISTER -> queue(Messages.registered(event.getId(), event.getTime(), realmName(event.getRealmId()),
                    event.getUserId(), details.get(Details.EMAIL)));
            case UPDATE_CREDENTIAL -> {
                if (PASSKEY_TYPE.equals(details.get(Details.CREDENTIAL_TYPE))) {
                    passkeyMessage(event).ifPresent(this::queue);
                }
            }
            case DELETE_ACCOUNT -> queue(Messages.deleted(event.getId(), event.getTime(), realmName(event.getRealmId()), event.getUserId()));
            default -> { }
        }
    }

    @Override
    public void onEvent(AdminEvent event, boolean includeRepresentation) {
        if (event.getResourceType() == ResourceType.USER && event.getOperationType() == OperationType.DELETE) {
            String path = event.getResourcePath();
            String userId = path.substring(path.lastIndexOf('/') + 1);
            queue(Messages.deleted(event.getId(), event.getTime(), realmName(event.getRealmId()), userId));
        }
    }

    /** Keycloak has stored these keys both as standard and as URL-safe base64 over the years. */
    static byte[] decodeBase64(String s) {
        String clean = s.replace('-', '+').replace('_', '/').replace("=", "");
        return Base64.getDecoder().decode(clean + "==".substring(0, (4 - clean.length() % 4) % 4));
    }

    private String realmName(String realmId) {
        RealmModel realm = session.realms().getRealm(realmId);
        return realm == null ? realmId : realm.getName();
    }

    private Optional<String> passkeyMessage(Event event) {
        RealmModel realm = session.realms().getRealm(event.getRealmId());
        UserModel user = realm == null ? null : session.users().getUserById(realm, event.getUserId());
        if (user == null) return Optional.empty();
        String wantedId = event.getDetails().get(Details.CREDENTIAL_ID);
        return user.credentialManager().getStoredCredentialsByTypeStream(PASSKEY_TYPE)
                .filter(c -> wantedId == null || wantedId.equals(c.getId()))
                .reduce((a, b) -> b.getCreatedDate() != null && a.getCreatedDate() != null
                        && b.getCreatedDate() > a.getCreatedDate() ? b : a)
                .flatMap(c -> {
                    var data = WebAuthnCredentialModel.createFromCredentialModel(c).getWebAuthnCredentialData();
                    try {
                        CoseKey key = CoseKey.parseP256(decodeBase64(data.getCredentialPublicKey()));
                        return Optional.of(Messages.passkeyAdded(event.getId(), event.getTime(), realmName(event.getRealmId()),
                                event.getUserId(), Base64.getUrlEncoder().withoutPadding().encodeToString(decodeBase64(data.getCredentialId())), key));
                    } catch (IllegalArgumentException e) {
                        LOG.warnf("Passkey of %s can't be used for a Society4 wallet: %s", event.getUserId(), e.getMessage());
                        return Optional.empty();
                    }
                });
    }

    private void queue(String message) {
        pending.add(message);
        if (enlisted) return;
        enlisted = true;
        session.getTransactionManager().enlistAfterCompletion(new AbstractKeycloakTransaction() {
            @Override
            protected void commitImpl() {
                pending.forEach(webhook::send);
                pending.clear();
            }

            @Override
            protected void rollbackImpl() {
                pending.clear();
            }
        });
    }

    @Override
    public void close() { }
}
