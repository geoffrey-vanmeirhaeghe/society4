// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;

/**
 * Reads the public half of a passkey (a COSE key, stored by Keycloak) and returns the two
 * numbers the Society4 wallet contract needs: the x and y coordinates of a P-256 key.
 *
 * Passkeys can also use other key types. Society4 wallets only accept P-256 (ES256), so the
 * realm only allows ES256 and anything else is refused here.
 */
public final class CoseKey {
    public final String x;
    public final String y;

    private CoseKey(byte[] x, byte[] y) {
        this.x = "0x" + HexFormat.of().formatHex(x);
        this.y = "0x" + HexFormat.of().formatHex(y);
    }

    public static CoseKey parseP256(byte[] cose) {
        Map<Long, Object> map = new Cbor(cose).readIntKeyMap();
        if (!Long.valueOf(2).equals(map.get(1L))) throw new IllegalArgumentException("not an EC2 key");
        if (!Long.valueOf(-7).equals(map.get(3L))) throw new IllegalArgumentException("not ES256");
        if (!Long.valueOf(1).equals(map.get(-1L))) throw new IllegalArgumentException("not the P-256 curve");
        if (!(map.get(-2L) instanceof byte[] x) || x.length != 32) throw new IllegalArgumentException("bad x");
        if (!(map.get(-3L) instanceof byte[] y) || y.length != 32) throw new IllegalArgumentException("bad y");
        return new CoseKey(x, y);
    }

    /** Just enough CBOR for a COSE key: a map with integer keys and integer or byte-string values. */
    private static final class Cbor {
        private final ByteArrayInputStream in;

        Cbor(byte[] bytes) {
            this.in = new ByteArrayInputStream(bytes);
        }

        Map<Long, Object> readIntKeyMap() {
            int head = next();
            if (head >> 5 != 5) throw new IllegalArgumentException("COSE key is not a map");
            long size = length(head & 0x1f);
            if (size > 16) throw new IllegalArgumentException("COSE key too large");
            Map<Long, Object> map = new HashMap<>();
            for (long i = 0; i < size; i++) {
                Object key = readItem();
                if (!(key instanceof Long k)) throw new IllegalArgumentException("COSE key has a non-integer label");
                map.put(k, readItem());
            }
            return map;
        }

        private Object readItem() {
            int head = next();
            int major = head >> 5;
            long arg = length(head & 0x1f);
            return switch (major) {
                case 0 -> arg;
                case 1 -> -1 - arg;
                case 2, 3 -> {
                    if (arg > 1024) throw new IllegalArgumentException("COSE value too large");
                    byte[] b = new byte[(int) arg];
                    if (in.readNBytes(b, 0, b.length) != arg) throw new IllegalArgumentException("COSE key truncated");
                    yield major == 2 ? b : new String(b, java.nio.charset.StandardCharsets.UTF_8);
                }
                default -> throw new IllegalArgumentException("unexpected CBOR type " + major);
            };
        }

        private long length(int info) {
            if (info < 24) return info;
            int bytes = switch (info) {
                case 24 -> 1;
                case 25 -> 2;
                case 26 -> 4;
                case 27 -> 8;
                default -> throw new IllegalArgumentException("unsupported CBOR length");
            };
            long v = 0;
            for (int i = 0; i < bytes; i++) v = (v << 8) | next();
            if (v < 0) throw new IllegalArgumentException("CBOR length overflow");
            return v;
        }

        private int next() {
            int b = in.read();
            if (b < 0) throw new IllegalArgumentException("COSE key truncated");
            return b;
        }
    }
}
