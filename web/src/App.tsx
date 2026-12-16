import { useState } from "react";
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
      return <Welcome onStart={() => go("vouches")} />;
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
      <h1>Help each other, fairly.</h1>
      <p className="lead">Society4 keeps track of who helped whom in your circles: daycare, tools, repairs. No money, no points to trade.</p>
      <button className="primary big" onClick={onStart}>
        Create my account
      </button>
      <p className="small muted">You confirm with your fingerprint or face. Your phone keeps your key: no password, no seed phrase.</p>
      <button className="link">I already have an account</button>
    </main>
  );
}

function Vouches({ onDone }: { onDone: () => void }) {
  return (
    <main className="page">
      <h1>Almost there</h1>
      <p className="lead">Two members who know you need to vouch for you. Send them your link.</p>
      <div className="card">
        <div className="progress">
          <div className="step done">
            <span className="dot">✓</span> Lien vouched for you
          </div>
          <div className="step">
            <span className="dot">2</span> Waiting for one more
          </div>
        </div>
      </div>
      <div className="card share">
        <div className="small muted">Your link</div>
        <div className="mono">society4.app/v/geoffrey-7KQ2</div>
        <button className="secondary">Share link</button>
      </div>
      <p className="small muted">Tip: set up a backup on a second device or print a recovery card, so you never get locked out.</p>
      <button className="link" onClick={onDone}>
        Preview the app →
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
          <div className="small muted">Hi {me.name}</div>
          <h1>Your circles</h1>
        </div>
        <div className="avatar">{me.name[0]}</div>
      </header>

      <section className="card notice">
        <div className="small strong">To check</div>
        <p>
          {check.helper.name} logged <b>{check.what.toLowerCase()}</b> for you on {check.when}.
        </p>
        <div className="row">
          <button className="secondary" onClick={onCheck}>
            Something's not right
          </button>
          <span className="small muted">Counts as yes in {check.daysLeft} days</span>
        </div>
      </section>

      {circles.map((c, i) => (
        <button key={c.id} className="card circle-card" onClick={i === 0 ? openCircle : undefined}>
          <div>
            <div className="strong">{c.name}</div>
            <div className="small muted">
              {c.kind} · {c.members.length} people
            </div>
          </div>
          <Faces people={c.members.map((m) => m.name)} />
        </button>
      ))}

      {invites.map((inv) => (
        <section key={inv.circle} className="card invite">
          <div>
            <div className="small muted">Invite from {inv.from}</div>
            <div className="strong">{inv.circle}</div>
          </div>
          <div className="row">
            <button className="secondary">Read agreement</button>
            <button className="primary">Join</button>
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
        ← Circles
      </button>
      <h1>{circle.name}</h1>
      <div className="small muted">
        {circle.kind} · {circle.members.length} families
      </div>
      <div className="tabs">
        {(["help", "agreement", "people"] as const).map((t) => (
          <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
            {t === "help" ? "Help" : t === "agreement" ? "Agreement" : "People"}
          </button>
        ))}
      </div>

      {tab === "help" && (
        <>
          {circle.entries.map((e) => (
            <div key={e.id} className="entry">
              <div>
                <div>
                  <b>{e.helper.id === me.id ? "You" : e.helper.name}</b> helped{" "}
                  <b>{e.helped.id === me.id ? "you" : e.helped.name}</b>
                </div>
                <div className="small muted">
                  {e.what} · {e.when} · {e.hours}h
                </div>
              </div>
              <StatusPill status={e.status} />
            </div>
          ))}
          <button className="primary fab" onClick={onLog}>
            + Log help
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
          <button className="secondary">Propose a change</button>
          <p className="small muted">A change needs two thirds of the circle and only applies from then on.</p>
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
          <button className="secondary">Invite someone</button>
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
      <h1>Log help you gave</h1>
      <label>
        Who did you help?
        <div className="chips">
          {others.map((m, i) => (
            <span key={m.id} className={i === 0 ? "chip active" : "chip"}>
              {m.name}
            </span>
          ))}
        </div>
      </label>
      <label>
        What did you do?
        <input defaultValue="Afternoon care, 3 kids" />
      </label>
      <div className="row">
        <label className="grow">
          When
          <input defaultValue="Wed 16 Dec" />
        </label>
        <label className="grow">
          Hours
          <input defaultValue="4" inputMode="numeric" />
        </label>
      </div>
      <p className="small muted">Lien gets 7 days to say if something's not right. If Lien says nothing, it counts.</p>
      <button className="primary big">Log it</button>
    </main>
  );
}

function Check({ entry, back }: { entry: HelpEntry; back: () => void }) {
  return (
    <main className="page">
      <button className="back" onClick={back}>
        ← Back
      </button>
      <h1>Something's not right?</h1>
      <div className="card">
        <div>
          <b>{entry.helper.name}</b> helped <b>you</b>
        </div>
        <div className="small muted">
          {entry.what} · {entry.when} · {entry.hours}h
        </div>
      </div>
      <label>
        Tell {entry.helper.name} what's wrong
        <textarea rows={4} placeholder="For example: it was 2 hours, not 4." />
      </label>
      <p className="small muted">
        This only puts this entry on hold, so you can talk it through. You can take it back any time. Nobody is
        punished automatically.
      </p>
      <button className="primary big">Put on hold</button>
      <button className="link" onClick={back}>
        It's fine, leave it
      </button>
    </main>
  );
}

// ------------------------------------------------------------------ bits

function StatusPill({ status }: { status: Status }) {
  const label = { waiting: "Waiting", confirmed: "Confirmed", onhold: "On hold" }[status];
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
