import { useState } from "react";
import { t } from "./i18n";
import { circles, daycare, invites, me, type Circle, type HelpEntry, type Status } from "./mock";

export type Screen = "welcome" | "vouches" | "home" | "circle" | "log" | "object";
const SCREENS: Screen[] = ["welcome", "vouches", "home", "circle", "log", "object"];

export function initialScreen(): Screen {
  const s = new URLSearchParams(location.search).get("screen") as Screen | null;
  return s && SCREENS.includes(s) ? s : "welcome";
}

export function App() {
  const [screen, go] = useState<Screen>(initialScreen);
  const [circle] = useState<Circle>(daycare);
  const toCheck = circle.entries.find((e) => e.helped.id === me.id && e.status === "waiting")!;

  switch (screen) {
    case "welcome":
      // Anyone can join (open door, 21 Dec 2026). The vouches screen stays for apps that choose vouching.
      return <Welcome onStart={() => go("home")} />;
    case "vouches":
      return <Vouches onDone={() => go("home")} />;
    case "home":
      return <Home openCircle={() => go("circle")} check={toCheck} onCheck={() => go("object")} />;
    case "circle":
      return <CircleView circle={circle} back={() => go("home")} onLog={() => go("log")} />;
    case "log":
      return <LogHelp circle={circle} back={() => go("circle")} />;
    case "object":
      return <Check entry={toCheck} back={() => go("home")} />;
  }
}

// ------------------------------------------------------------------ joining

function Welcome({ onStart }: { onStart: () => void }) {
  return (
    <main className="page center">
      <div className="logo">S4</div>
      <h1>{t.welcome.title}</h1>
      <p className="lead">{t.welcome.lead}</p>
      <button className="primary big" onClick={onStart}>
        {t.welcome.create}
      </button>
      <p className="small muted">{t.welcome.note}</p>
      <button className="link">{t.welcome.haveAccount}</button>
    </main>
  );
}

function Vouches({ onDone }: { onDone: () => void }) {
  return (
    <main className="page">
      <h1>{t.vouches.title}</h1>
      <p className="lead">{t.vouches.lead}</p>
      <div className="card">
        <div className="progress">
          <div className="step done">
            <span className="dot">✓</span> {t.vouches.vouched("Lien")}
          </div>
          <div className="step">
            <span className="dot">2</span> {t.vouches.waiting}
          </div>
        </div>
      </div>
      <div className="card share">
        <div className="small muted">{t.vouches.yourLink}</div>
        <div className="mono">society4.app/v/geoffrey-7KQ2</div>
        <button className="secondary">{t.vouches.share}</button>
      </div>
      <p className="small muted">{t.vouches.tip}</p>
      <button className="link" onClick={onDone}>
        {t.vouches.preview}
      </button>
    </main>
  );
}

// ------------------------------------------------------------------ home

function Home({ openCircle, check, onCheck }: { openCircle: () => void; check: HelpEntry; onCheck: () => void }) {
  return (
    <main className="page">
      <header className="top">
        <div>
          <div className="small muted">{t.home.hi(me.name)}</div>
          <h1>{t.home.title}</h1>
        </div>
        <div className="avatar">{me.name[0]}</div>
      </header>

      <section className="card notice">
        <div className="small strong">{t.home.toCheck}</div>
        <p>
          {(() => {
            const [before, what, after] = t.home.logged(check.helper.name, check.what.toLowerCase(), check.when);
            return (
              <>
                {before}
                <b>{what}</b>
                {after}
              </>
            );
          })()}
        </p>
        <div className="row">
          <button className="secondary" onClick={onCheck}>
            {t.home.notRight}
          </button>
          <span className="small muted">{t.home.countsIn(check.daysLeft ?? 7)}</span>
        </div>
      </section>

      {circles.map((c, i) => (
        <button key={c.id} className="card circle-card" onClick={i === 0 ? openCircle : undefined}>
          <div>
            <div className="strong">{c.name}</div>
            <div className="small muted">
              {t.kinds[c.kind]} · {t.home.people(c.members.length)}
            </div>
          </div>
          <Faces people={c.members.map((m) => m.name)} />
        </button>
      ))}

      {invites.map((inv) => (
        <section key={inv.circle} className="card invite">
          <div>
            <div className="small muted">{t.home.inviteFrom(inv.from)}</div>
            <div className="strong">{inv.circle}</div>
          </div>
          <div className="row">
            <button className="secondary">{t.home.readAgreement}</button>
            <button className="primary">{t.home.join}</button>
          </div>
        </section>
      ))}
    </main>
  );
}

// ------------------------------------------------------------------ circle

function CircleView({ circle, back, onLog }: { circle: Circle; back: () => void; onLog: () => void }) {
  const [tab, setTab] = useState<"help" | "agreement" | "people">("help");
  return (
    <main className="page">
      <button className="back" onClick={back}>
        {t.circle.back}
      </button>
      <h1>{circle.name}</h1>
      <div className="small muted">
        {t.kinds[circle.kind]} · {t.circle.families(circle.members.length)}
      </div>
      <div className="tabs">
        {(["help", "agreement", "people"] as const).map((tab_) => (
          <button key={tab_} className={tab === tab_ ? "tab active" : "tab"} onClick={() => setTab(tab_)}>
            {t.circle.tabs[tab_]}
          </button>
        ))}
      </div>

      {tab === "help" && (
        <>
          {circle.entries.map((e) => (
            <div key={e.id} className="entry">
              <div>
                <div>
                  <b>{e.helper.id === me.id ? t.circle.you : e.helper.name}</b> {t.circle.helped}{" "}
                  <b>{e.helped.id === me.id ? t.circle.youObject : e.helped.name}</b>
                </div>
                <div className="small muted">
                  {e.what} · {e.when} · {t.hoursShort(e.hours)}
                </div>
              </div>
              <StatusPill status={e.status} />
            </div>
          ))}
          <button className="primary fab" onClick={onLog}>
            {t.circle.logHelp}
          </button>
        </>
      )}

      {tab === "agreement" && (
        <div className="card">
          <ol className="agreement">
            {circle.agreement.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ol>
          <button className="secondary">{t.circle.proposeChange}</button>
          <p className="small muted">{t.circle.changeNote}</p>
        </div>
      )}

      {tab === "people" && (
        <div className="card">
          {circle.members.map((m) => (
            <div key={m.id} className="person">
              <div className="avatar small">{m.name[0]}</div>
              {m.name}
            </div>
          ))}
          <button className="secondary">{t.circle.invite}</button>
        </div>
      )}
    </main>
  );
}

function LogHelp({ circle, back }: { circle: Circle; back: () => void }) {
  const others = circle.members.filter((m) => m.id !== me.id);
  return (
    <main className="page">
      <button className="back" onClick={back}>
        ← {circle.name}
      </button>
      <h1>{t.log.title}</h1>
      <label>
        {t.log.who}
        <div className="chips">
          {others.map((m, i) => (
            <span key={m.id} className={i === 0 ? "chip active" : "chip"}>
              {m.name}
            </span>
          ))}
        </div>
      </label>
      <label>
        {t.log.what}
        <input defaultValue="Namiddagopvang, 3 kinderen" />
      </label>
      <div className="row">
        <label className="grow">
          {t.log.when}
          <input defaultValue="wo 16 dec" />
        </label>
        <label className="grow">
          {t.log.hours}
          <input defaultValue="4" inputMode="numeric" />
        </label>
      </div>
      <p className="small muted">{t.log.note(others[0].name)}</p>
      <button className="primary big">{t.log.submit}</button>
    </main>
  );
}

function Check({ entry, back }: { entry: HelpEntry; back: () => void }) {
  return (
    <main className="page">
      <button className="back" onClick={back}>
        {t.check.back}
      </button>
      <h1>{t.check.title}</h1>
      <div className="card">
        <div>
          <b>{entry.helper.name}</b> {t.check.helpedYou} <b>{t.circle.youObject}</b>
        </div>
        <div className="small muted">
          {entry.what} · {entry.when} · {t.hoursShort(entry.hours)}
        </div>
      </div>
      <label>
        {t.check.tell(entry.helper.name)}
        <textarea rows={4} placeholder={t.check.placeholder} />
      </label>
      <p className="small muted">{t.check.note}</p>
      <button className="primary big">{t.check.submit}</button>
      <button className="link" onClick={back}>
        {t.check.fine}
      </button>
    </main>
  );
}

// ------------------------------------------------------------------ bits

function StatusPill({ status }: { status: Status }) {
  const label = t.status[status];
  return <span className={`pill ${status}`}>{label}</span>;
}

function Faces({ people }: { people: string[] }) {
  return (
    <div className="faces">
      {people.slice(0, 4).map((p) => (
        <div key={p} className="avatar tiny">
          {p[0]}
        </div>
      ))}
    </div>
  );
}
