// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HexFormat;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.jboss.logging.Logger;

/**
 * Sends one signed message to the Society4 backbone.
 *
 * The receiver checks the signature: header {@code Society4-Signature: t=<unix seconds>,v1=<hex>}
 * where v1 = HMAC-SHA256(secret, "<t>.<body>"). Messages older than a few minutes should be refused,
 * and the {@code id} field makes repeats harmless (the same event can arrive twice after a retry).
 */
public final class Webhook {
    private static final Logger LOG = Logger.getLogger(Webhook.class);
    static final int ATTEMPTS = 5;

    private final URI url;
    private final byte[] secret;
    private final HttpClient http;
    private final long baseDelayMillis;

    public Webhook(String url, String secret) {
        this(url, secret, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(), 1000);
    }

    Webhook(String url, String secret, HttpClient http, long baseDelayMillis) {
        if (secret == null || secret.length() < 32) {
            throw new IllegalArgumentException("Society4 webhook secret must be at least 32 characters");
        }
        this.url = URI.create(url);
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
        this.http = http;
        this.baseDelayMillis = baseDelayMillis;
    }

    public static String signature(byte[] secret, long timestamp, String body) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            byte[] sig = mac.doFinal((timestamp + "." + body).getBytes(StandardCharsets.UTF_8));
            return "t=" + timestamp + ",v1=" + HexFormat.of().formatHex(sig);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Sends in the background, retrying with growing pauses. Never blocks a login. */
    public CompletableFuture<Boolean> send(String body) {
        return attempt(body, 1);
    }

    private CompletableFuture<Boolean> attempt(String body, int n) {
        long now = System.currentTimeMillis() / 1000;
        HttpRequest req = HttpRequest.newBuilder(url)
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .header("Society4-Signature", signature(secret, now, body))
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        return http.sendAsync(req, HttpResponse.BodyHandlers.discarding())
                .handle((res, err) -> res != null && res.statusCode() / 100 == 2)
                .thenCompose(ok -> {
                    if (ok) return CompletableFuture.completedFuture(true);
                    if (n >= ATTEMPTS) {
                        LOG.warnf("Society4 backbone did not accept an event after %d tries", ATTEMPTS);
                        return CompletableFuture.completedFuture(false);
                    }
                    long delay = baseDelayMillis * (1L << (n - 1));
                    return CompletableFuture.supplyAsync(() -> null,
                                    CompletableFuture.delayedExecutor(delay, TimeUnit.MILLISECONDS))
                            .thenCompose(x -> attempt(body, n + 1));
                });
    }
}
