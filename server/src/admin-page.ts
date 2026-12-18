// SPDX-License-Identifier: EUPL-1.2
// The admin page itself: one static HTML page that talks to /admin/api with the admin key.
// App names and links come from strangers, so they are only ever set as text, never as HTML.
export const ADMIN_PAGE = `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'">
<meta name="referrer" content="no-referrer">
<title>Society4 beheer</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 960px; padding: 1rem; color: #1a1a1a; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: .5rem; border-bottom: 1px solid #ddd; vertical-align: top; }
  tr.new { background: #fff8e1; }
  tr.paused { color: #888; }
  button { font: inherit; padding: .25rem .75rem; margin: 0 .25rem .25rem 0; }
  input { font: inherit; padding: .25rem; }
  .msg { min-height: 1.5em; }
</style>
</head>
<body>
<h1>Society4 beheer</h1>
<p id="login">
  <label>Beheersleutel <input id="key" type="password" autocomplete="current-password"></label>
  <button id="go">Openen</button>
</p>
<div id="main" hidden>
  <h2>Apps</h2>
  <p>Nieuwe apps staan geel gemarkeerd tot je ze nagekeken hebt. Pauzeren werkt meteen: de app kan niets meer sturen, en wat ze eerder stuurde telt niet mee zolang ze gepauzeerd is.</p>
  <table>
    <thead><tr><th>App</th><th>Team</th><th>Code</th><th>Mensen</th><th>Kringen</th><th>Bijdragen</th><th></th></tr></thead>
    <tbody id="apps"></tbody>
  </table>
  <h2>Account herstellen</h2>
  <p>Verwijdert de passkeys van de persoon en stuurt een e-mail om een nieuwe te maken.</p>
  <label>Society4-nummer <input id="number" inputmode="numeric"></label>
  <button id="reset">Herstellen</button>
</div>
<p class="msg" id="msg" role="status"></p>
<script>
const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem("s4-admin") || "";
const say = (t) => { $("msg").textContent = t; };
async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: "Bearer " + key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { sessionStorage.removeItem("s4-admin"); $("main").hidden = true; $("login").hidden = false; throw new Error("Verkeerde beheersleutel"); }
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data && data.error ? data.error : "Mislukt (" + res.status + ")");
  return data;
}
function cell(row, text) { const td = document.createElement("td"); td.textContent = text; row.append(td); return td; }
function button(td, text, fn) { const b = document.createElement("button"); b.textContent = text; b.onclick = () => fn().then(load).catch((e) => say(e.message)); td.append(b); }
async function load() {
  const { apps } = await call("GET", "/admin/api/apps");
  const body = $("apps");
  body.replaceChildren();
  for (const a of apps) {
    const tr = document.createElement("tr");
    if (!a.reviewedAt) tr.className = "new";
    if (a.paused) tr.className = "paused";
    cell(tr, "#" + a.id + " " + a.name + (a.paused ? " (gepauzeerd)" : ""));
    cell(tr, a.team);
    const code = cell(tr, "");
    if (/^https:\\/\\//.test(a.codeUrl)) { const l = document.createElement("a"); l.href = a.codeUrl; l.rel = "noopener noreferrer"; l.target = "_blank"; l.textContent = a.codeUrl; code.append(l); }
    cell(tr, a.people); cell(tr, a.circles); cell(tr, a.contributions);
    const actions = cell(tr, "");
    if (!a.reviewedAt) button(actions, "Nagekeken", () => call("POST", "/admin/api/apps/" + a.id + "/reviewed"));
    button(actions, a.paused ? "Hervatten" : "Pauzeren", () => call("POST", "/admin/api/apps/" + a.id + "/pause", { paused: !a.paused }));
    button(actions, "Nieuwe sleutel", async () => {
      if (!confirm("De oude sleutel van " + a.name + " stopt meteen. Doorgaan?")) return;
      const { key: k } = await call("POST", "/admin/api/apps/" + a.id + "/new-key");
      prompt("Nieuwe sleutel voor " + a.name + " (geef die enkel aan het team):", k);
    });
    body.append(tr);
  }
}
async function open() {
  key = key || $("key").value;
  await load();
  sessionStorage.setItem("s4-admin", key);
  $("login").hidden = true; $("main").hidden = false; say("");
}
$("go").onclick = () => { key = $("key").value; open().catch((e) => say(e.message)); };
$("reset").onclick = () => {
  const n = $("number").value.trim();
  if (!/^[1-9][0-9]*$/.test(n)) return say("Geef een Society4-nummer");
  call("POST", "/admin/api/people/" + n + "/reset").then(() => say("E-mail verstuurd naar nummer " + n)).catch((e) => say(e.message));
};
if (key) open().catch((e) => say(e.message));
</script>
</body>
</html>
`;
