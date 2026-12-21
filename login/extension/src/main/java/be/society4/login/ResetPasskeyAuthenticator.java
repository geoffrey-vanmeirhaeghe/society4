// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import java.util.List;
import org.keycloak.Config;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticatorFactory;
import org.keycloak.models.AuthenticationExecutionModel.Requirement;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;
import org.keycloak.provider.ProviderConfigProperty;

/**
 * Email recovery (decided 21 Dec 2026): the last step of the "lost your passkey?" flow. After the person
 * opened the link in their email, they make a new passkey on the device they're using. The login then
 * tells the backbone (passkey.added), and the backbone recovers their Society4 account onto it: that
 * waits 14 days, alerts them, and their old phone can cancel it.
 */
public final class ResetPasskeyAuthenticator implements Authenticator, AuthenticatorFactory {
    public static final String ID = "society4-reset-passkey";
    static final String REGISTER_PASSKEY = "webauthn-register-passwordless";

    @Override
    public void authenticate(AuthenticationFlowContext context) {
        UserModel user = context.getUser();
        if (user != null) user.addRequiredAction(REGISTER_PASSKEY);
        context.success();
    }

    @Override public void action(AuthenticationFlowContext context) { context.success(); }
    @Override public boolean requiresUser() { return true; }
    @Override public boolean configuredFor(KeycloakSession session, RealmModel realm, UserModel user) { return true; }
    @Override public void setRequiredActions(KeycloakSession session, RealmModel realm, UserModel user) { }
    @Override public void close() { }

    // ---- factory

    @Override public String getId() { return ID; }
    @Override public Authenticator create(KeycloakSession session) { return this; }
    @Override public String getDisplayType() { return "Society4: make a new passkey"; }
    @Override public String getHelpText() { return "After the email link, the person makes a new passkey on this device."; }
    @Override public String getReferenceCategory() { return "webauthn-passwordless"; }
    @Override public boolean isConfigurable() { return false; }
    @Override public boolean isUserSetupAllowed() { return false; }
    @Override public Requirement[] getRequirementChoices() { return new Requirement[] { Requirement.REQUIRED, Requirement.DISABLED }; }
    @Override public List<ProviderConfigProperty> getConfigProperties() { return List.of(); }
    @Override public void init(Config.Scope config) { }
    @Override public void postInit(KeycloakSessionFactory factory) { }
}
