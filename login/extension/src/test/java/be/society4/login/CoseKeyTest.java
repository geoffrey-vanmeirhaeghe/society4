// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.ByteArrayOutputStream;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class CoseKeyTest {
    static final byte[] X = HexFormat.of().parseHex("11".repeat(32));
    static final byte[] Y = HexFormat.of().parseHex("22".repeat(32));

    /** Builds a COSE key the way an authenticator does: {1:2, 3:alg, -1:crv, -2:x, -3:y}. */
    static byte[] cose(int kty, int alg, int crv, byte[] x, byte[] y) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write(0xa5);
        o.write(0x01); writeInt(o, kty);
        o.write(0x03); writeInt(o, alg);
        o.write(0x20); writeInt(o, crv);
        o.write(0x21); o.write(0x58); o.write(x.length); o.writeBytes(x);
        o.write(0x22); o.write(0x58); o.write(y.length); o.writeBytes(y);
        return o.toByteArray();
    }

    static void writeInt(ByteArrayOutputStream o, int v) {
        if (v >= 0) o.write(v); else o.write(0x20 | (-1 - v));
    }

    @Test
    void readsTheTwoNumbersOfAP256Passkey() {
        CoseKey key = CoseKey.parseP256(cose(2, -7, 1, X, Y));
        assertEquals("0x" + "11".repeat(32), key.x);
        assertEquals("0x" + "22".repeat(32), key.y);
    }

    @Test
    void refusesKeysTheWalletCannotUse() {
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(cose(2, -257, 1, X, Y)), "RS256");
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(cose(2, -7, 2, X, Y)), "P-384");
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(cose(1, -7, 1, X, Y)), "OKP");
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(cose(2, -7, 1, new byte[31], Y)), "short x");
    }

    @Test
    void refusesBrokenInput() {
        byte[] good = cose(2, -7, 1, X, Y);
        byte[] cut = java.util.Arrays.copyOf(good, good.length - 5);
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(cut));
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(new byte[] {0x01}));
        assertThrows(IllegalArgumentException.class, () -> CoseKey.parseP256(new byte[0]));
    }

    @Test
    void readsKeysStoredAsEitherKindOfBase64() {
        byte[] key = cose(2, -7, 1, X, Y);
        String std = java.util.Base64.getEncoder().encodeToString(key);
        String url = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(key);
        org.junit.jupiter.api.Assertions.assertArrayEquals(key, Society4EventListener.decodeBase64(std));
        org.junit.jupiter.api.Assertions.assertArrayEquals(key, Society4EventListener.decodeBase64(url));
    }
}
