// SPDX-License-Identifier: EUPL-1.2
package be.society4.login;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class WebhookTest {
    static final String SECRET = "a-test-secret-that-is-long-enough-32";
    HttpServer server;

    record Received(String body, String signature) { }

    String start(int failFirst, List<Received> got) throws Exception {
        AtomicInteger calls = new AtomicInteger();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/events", ex -> {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            got.add(new Received(body, ex.getRequestHeaders().getFirst("Society4-Signature")));
            int status = calls.incrementAndGet() <= failFirst ? 503 : 204;
            ex.sendResponseHeaders(status, -1);
            ex.close();
        });
        server.start();
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/events";
    }

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    @Test
    void signsEveryMessageSoTheBackboneCanCheckItCameFromTheLogin() throws Exception {
        List<Received> got = new CopyOnWriteArrayList<>();
        Webhook hook = new Webhook(start(0, got), SECRET, HttpClient.newHttpClient(), 10);
        assertTrue(hook.send("{\"id\":\"1\"}").get(5, TimeUnit.SECONDS));
        Received r = got.get(0);
        assertEquals("{\"id\":\"1\"}", r.body());
        long t = Long.parseLong(r.signature().substring(2, r.signature().indexOf(',')));
        assertEquals(Webhook.signature(SECRET.getBytes(StandardCharsets.UTF_8), t, r.body()), r.signature());
        // A different secret gives a different signature.
        assertFalse(Webhook.signature("another-secret-another-secret-12345".getBytes(StandardCharsets.UTF_8), t, r.body())
                .equals(r.signature()));
    }

    @Test
    void retriesWhenTheBackboneIsBrieflyDown() throws Exception {
        List<Received> got = new CopyOnWriteArrayList<>();
        Webhook hook = new Webhook(start(2, got), SECRET, HttpClient.newHttpClient(), 10);
        assertTrue(hook.send("{}").get(5, TimeUnit.SECONDS));
        assertEquals(3, got.size());
    }

    @Test
    void givesUpAfterFiveTriesWithoutBlocking() throws Exception {
        List<Received> got = new CopyOnWriteArrayList<>();
        Webhook hook = new Webhook(start(99, got), SECRET, HttpClient.newHttpClient(), 10);
        assertFalse(hook.send("{}").get(5, TimeUnit.SECONDS));
        assertEquals(Webhook.ATTEMPTS, got.size());
    }

    @Test
    void refusesAShortSecret() {
        assertThrows(IllegalArgumentException.class, () -> new Webhook("http://127.0.0.1/", "short"));
        assertThrows(IllegalArgumentException.class, () -> new Webhook("http://127.0.0.1/", null));
    }

    @Test
    void escapesTextInMessages() {
        assertEquals("\"a\\\"b\\\\c\\u000a\"", Messages.str("a\"b\\c\n"));
        String m = Messages.registered("e1", 5, "society4", "p1", "x\"@y.be");
        assertEquals("{\"id\":\"e1\",\"type\":\"person.registered\",\"time\":5,\"realm\":\"society4\",\"personId\":\"p1\",\"email\":\"x\\\"@y.be\"}", m);
    }
}
