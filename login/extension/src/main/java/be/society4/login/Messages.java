// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

/** Builds the small JSON messages for the backbone. Kept dependency-free on purpose. */
final class Messages {
    private Messages() { }

    static String registered(String id, long time, String realm, String personId, String email) {
        return "{\"id\":" + str(id) + ",\"type\":\"person.registered\",\"time\":" + time
                + ",\"realm\":" + str(realm) + ",\"personId\":" + str(personId)
                + (email == null ? "" : ",\"email\":" + str(email)) + "}";
    }

    static String passkeyAdded(String id, long time, String realm, String personId, String credentialId, CoseKey key) {
        return "{\"id\":" + str(id) + ",\"type\":\"passkey.added\",\"time\":" + time
                + ",\"realm\":" + str(realm) + ",\"personId\":" + str(personId)
                + ",\"passkey\":{\"credentialId\":" + str(credentialId)
                + ",\"x\":" + str(key.x) + ",\"y\":" + str(key.y) + "}}";
    }

    static String deleted(String id, long time, String realm, String personId) {
        return "{\"id\":" + str(id) + ",\"type\":\"person.deleted\",\"time\":" + time
                + ",\"realm\":" + str(realm) + ",\"personId\":" + str(personId) + "}";
    }

    static String str(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                default -> {
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
                }
            }
        }
        return b.append('"').toString();
    }
}
