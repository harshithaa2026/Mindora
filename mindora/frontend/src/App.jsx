import { useState, useEffect, useRef } from "react";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from "recharts";
import "./App.css";
import { Background, BreathingScene, MoodGarden, Affirmation } from "./Extras";

const API = "http://127.0.0.1:5001/api";
const GKEY = "mindora_gratitude_guest";

function apiFetch(url, opts = {}) {
  return fetch(url, opts);
}

// Fetch JSON safely: throws a clear error instead of crashing on HTML/404 pages.
async function getJSON(url, opts = {}) {
  const res = await apiFetch(url, opts);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

const OPTIONS = ["Not at all", "Several days", "More than half the days", "Nearly every day"];

/* ---------- Ambient sound (generated in code, no audio files needed) ---------- */
function AmbientPlayer() {
  const [sound, setSound] = useState("off");
  const audioRef = useRef(null);
  const startedRef = useRef(false);

  function stopAmbient() {
    const current = audioRef.current;
    if (!current) return;
    current.nodes.forEach((node) => {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch {}
    });
    audioRef.current = { ctx: current.ctx, master: current.master, nodes: [] };
  }

  function createNoiseBuffer(ctx, type) {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    if (type === "white") {
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    } else {
      let lastOut = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut * 3.5;
      }
    }
    return buffer;
  }

  async function selectSound(next) {
    stopAmbient();

    if (next === "off" || sound === next) {
      setSound("off");
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!audioRef.current?.ctx) {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = 0.25; // volume: 0 (silent) to 1 (loud)
      master.connect(ctx.destination);
      audioRef.current = { ctx, master, nodes: [] };
    }

    const { ctx, master } = audioRef.current;
    if (ctx.state === "suspended") await ctx.resume();

    const source = ctx.createBufferSource();
    source.buffer = createNoiseBuffer(ctx, next === "rain" ? "white" : "brown");
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const nodes = [source, filter, gain];

    if (next === "rain") {
      filter.type = "bandpass";
      filter.frequency.value = 1000;
      filter.Q.value = 0.5;
      gain.gain.value = 0.45;
    } else if (next === "forest") {
      filter.type = "lowpass";
      filter.frequency.value = 450;
      gain.gain.value = 0.35;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.12;
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain).connect(filter.frequency);
      lfo.start();
      nodes.push(lfo, lfoGain);
    } else if (next === "ocean") {
      filter.type = "lowpass";
      filter.frequency.value = 500;
      gain.gain.value = 0.4;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.1;
      lfoGain.gain.value = 0.32;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      nodes.push(lfo, lfoGain);
    }

    source.connect(filter).connect(gain).connect(master);
    source.start();

    audioRef.current = { ctx, master, nodes };
    setSound(next);
  }

  // Browsers block sound until the person interacts with the page once.
  // So the sound starts automatically on the first click, tap or key press.
  useEffect(() => {
    function autoStart(e) {
      if (startedRef.current) return;
      startedRef.current = true;
      window.removeEventListener("pointerdown", autoStart);
      window.removeEventListener("keydown", autoStart);
      // If they pressed one of the sound buttons themselves, let that button handle it.
      if (e.target?.closest?.(".ambient")) return;
      selectSound("rain"); // change to "ocean" or "forest" if you prefer
    }
    window.addEventListener("pointerdown", autoStart);
    window.addEventListener("keydown", autoStart);
    return () => {
      window.removeEventListener("pointerdown", autoStart);
      window.removeEventListener("keydown", autoStart);
    };
  }, []);

  useEffect(() => {
    return () => {
      stopAmbient();
      audioRef.current?.ctx?.close?.().catch(() => {});
    };
  }, []);

  return (
    <div className="ambient">
      <span>Sound:</span>
      {["off", "rain", "forest", "ocean"].map((item) => (
        <button
          key={item}
          type="button"
          className={sound === item ? "active" : ""}
          onClick={() => selectSound(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

/* ---------- App shell ---------- */
export default function App() {
  const [tab, setTab] = useState("checkin");
  const [streak, setStreak] = useState(0);
  const [crisis, setCrisis] = useState(null);
  const [messagedIds, setMessagedIds] = useState([]);
  const [mood, setMood] = useState("neutral");

  function resetSessionState() {
    setStreak(0);
    setMood("neutral");
    setCrisis(null);
    setTab("checkin");
  }

  function handleCrisis(data) {
    if (data && data.helplines) {
      setCrisis({ helplines: data.helplines, friends: data.friends || [] });
    }
  }

  async function messageFriend(id) {
    const res = await apiFetch(`${API}/friends/${id}/message`, { method: "POST" });
    if (res.ok) setMessagedIds((ids) => [...ids, id]);
  }

  return (
    <>
      <Background mood={mood} />
      <div className="app">
        <header>
          <div>
            <h1>Mindora</h1>
            <small className="tagline">Heal at your own pace</small>
          </div>
          <div>
            <span className="streak">Streak: {streak} day{streak === 1 ? "" : "s"}</span>
          </div>
        </header>

        <Affirmation />
        <AmbientPlayer />

        <nav>
          {["checkin", "journal", "chat", "history", "garden", "friends", "calm", "account"].map((t) => (
            <button key={t} type="button" className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
              {t === "checkin" ? "Check-in" : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>

        {crisis && (
          <div className="crisis">
            <h2>You deserve support right now</h2>
            <p>Please reach out to someone who can help. These lines are free:</p>
            <ul>
              {crisis.helplines.map((h) => (
                <li key={h.name}>{h.name} ({h.country}): <strong>{h.number}</strong></li>
              ))}
            </ul>
            <p>If you are in immediate danger, call your local emergency number now.</p>
            {crisis.friends.length > 0 && (
              <div>
                <p>Would you like me to send one gentle message to a friend, asking them to check in on you?</p>
                {crisis.friends.map((f) =>
                  messagedIds.includes(f.id) ? (
                    <p key={f.id}>Message sent to {f.name}.</p>
                  ) : (
                    <button key={f.id} type="button" onClick={() => messageFriend(f.id)}>
                      Yes, message {f.name}
                    </button>
                  )
                )}
              </div>
            )}
            <button type="button" className="link" onClick={() => setCrisis(null)}>Close</button>
          </div>
        )}

        {tab === "checkin" && <CheckIn onResult={(d) => { setStreak(d.streak ?? 0); handleCrisis(d); }} />}
        {tab === "journal" && <Journal onResult={(d) => { setStreak(d.streak ?? 0); if (d.entry) setMood(d.entry.mood); handleCrisis(d); }} />}
        {tab === "chat" && <Chat onResult={handleCrisis} />}
        {tab === "history" && <History onStreak={setStreak} />}
        {tab === "garden" && <Garden onMood={setMood} />}
        {tab === "account" && <Account onDeleted={resetSessionState} />}
        {tab === "friends" && <Friends />}
        {tab === "calm" && <Calm />}

        <footer>
          Mindora is a supportive check-in tool, not a medical service or a diagnosis.
          <br />Need help now? India: Tele-MANAS 14416. USA: 988.
        </footer>
      </div>
    </>
  );
}

/* ---------- PHQ-9 check-in ---------- */
function CheckIn({ onResult }) {
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState(Array(9).fill(0));
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getJSON(`${API}/phq9/questions`)
      .then((d) => setQuestions(Array.isArray(d) ? d : []))
      .catch(() => setError("Could not load the questions. Is the server running?"));
  }, []);

  async function submit() {
    setError("");
    try {
      const data = await getJSON(`${API}/phq9`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers }),
      });
      setResult(data.checkin);
      onResult(data);
    } catch (e) {
      setError("Could not submit your check-in. Please try again.");
    }
  }

  return (
    <section>
      <h2>Check-in</h2>
      <p>Over the last two weeks, how often have you been bothered by:</p>
      {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
      {questions.map((q, i) => (
        <div key={i} className="question">
          <p>{i + 1}. {q}</p>
          <select
            value={answers[i]}
            onChange={(e) => {
              const copy = [...answers];
              copy[i] = Number(e.target.value);
              setAnswers(copy);
            }}
          >
            {OPTIONS.map((label, v) => <option key={v} value={v}>{label}</option>)}
          </select>
        </div>
      ))}
      <button type="button" onClick={submit}>Submit check-in</button>
      {result && (
        <div className="result">
          <p>Your score: <strong>{result.score}</strong> out of 27 ({result.severity})</p>
          <p>This is a screening, not a diagnosis. Talking to a counsellor or doctor can help.</p>
        </div>
      )}
    </section>
  );
}

/* ---------- Journal ---------- */
function Journal({ onResult }) {
  const [text, setText] = useState("");
  const [entries, setEntries] = useState([]);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");

  function load() {
    getJSON(`${API}/journal`)
      .then((d) => setEntries(Array.isArray(d) ? d : []))
      .catch(() => setError("Could not load your entries. Is the server running?"));
  }
  useEffect(load, []);

  function dictate() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input is not supported in this browser. Please type instead.");
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onresult = (e) => setText((t) => (t + " " + e.results[0][0].transcript).trim());
    rec.start();
  }

  async function save() {
    if (!text.trim()) return;
    setError("");
    try {
      const data = await getJSON(`${API}/journal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      setText("");
      onResult(data);
      load();
    } catch (e) {
      setError("Could not save your entry. Please try again.");
    }
  }

  return (
    <section>
      <h2>Journal</h2>
      <p>How was your day? Write it, or tap the microphone and speak.</p>
      {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
      <div>
        <button type="button" onClick={dictate}>{listening ? "Listening..." : "Speak"}</button>
        <button type="button" onClick={save}>Save entry</button>
      </div>
      <h3>Past entries</h3>
      {entries.map((e) => (
        <div key={e.id} className="entry">
          <small>{new Date(e.time).toLocaleString()} - mood: {e.mood}</small>
          <p>{e.text}</p>
        </div>
      ))}
    </section>
  );
}

/* ---------- Safe-space chat ---------- */
function Chat({ onResult }) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "bot",
      text: "Hi, I am here to listen and share a few calming tips. I am not a therapist. How are you feeling today?",
      sources: [],
    },
  ]);
  const [busy, setBusy] = useState(false);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setMessages((m) => [...m, { role: "user", text }]);
    setInput("");
    setBusy(true);
    try {
      const data = await getJSON(`${API}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      setMessages((m) => [
        ...m,
        { role: "bot", text: data.reply, sources: data.sources || [] },
      ]);
      if (data.crisis) onResult(data);
    } catch (e) {
      setMessages((m) => [
        ...m,
        { role: "bot", text: "Sorry, I could not reach the server.", sources: [] },
      ]);
    }
    setBusy(false);
  }

  return (
    <section>
      <h2>Safe-space chat</h2>
      <div className="chatbox">
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "bubble user" : "bubble bot"}>
            <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{m.text}</p>
            {m.sources && m.sources.length > 0 && (
              <small>Based on: {m.sources.map((s) => s.title).join(", ")}</small>
            )}
          </div>
        ))}
        {busy && <p>Thinking...</p>}
      </div>
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && send()}
        placeholder="Type how you feel..."
      />
      <button type="button" onClick={send}>Send</button>
      <p><small>This chat shares general wellbeing tips only. It is not a therapist or a medical service.</small></p>
    </section>
  );
}

/* ---------- History chart ---------- */
function History({ onStreak }) {
  const [points, setPoints] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    getJSON(`${API}/history`)
      .then((d) => {
        setPoints(Array.isArray(d.points) ? d.points : []);
        onStreak(d.streak ?? 0);
      })
      .catch(() => setError("Could not load your history. Is the server running?"));
  }, []);

  const phq = points.filter((p) => p.kind === "PHQ-9")
    .map((p) => ({ date: new Date(p.time).toLocaleDateString(), score: p.value }));
  const journal = points.filter((p) => p.kind === "Journal")
    .map((p) => ({ date: new Date(p.time).toLocaleDateString(), score: p.value }));

  return (
    <section>
      <h2>Your mood over time</h2>
      {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
      <h3>PHQ-9 score (lower is better)</h3>
      {phq.length === 0 ? <p>No check-ins yet.</p> : (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={phq}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" />
            <YAxis domain={[0, 27]} />
            <Tooltip />
            <Line type="monotone" dataKey="score" stroke="#6c5ce7" />
          </LineChart>
        </ResponsiveContainer>
      )}
      <h3>Journal mood (higher is better)</h3>
      {journal.length === 0 ? <p>No journal entries yet.</p> : (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={journal}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" />
            <YAxis />
            <Tooltip />
            <Line type="monotone" dataKey="score" stroke="#00b894" />
          </LineChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}

/* ---------- 3D mood garden ---------- */
function Garden({ onMood }) {
  const [points, setPoints] = useState([]);
  const [error, setError] = useState("");

  const load = () =>
    getJSON(`${API}/history`)
      .then((d) => setPoints(Array.isArray(d.points) ? d.points : []))
      .catch(() => setError("Could not load your garden. Is the server running?"));
  useEffect(() => { load(); }, []);

  async function log(v) {
    try {
      await getJSON(`${API}/mood`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: v }),
      });
      onMood(v >= 4 ? "good" : v <= 2 ? "low" : "neutral");
      load();
    } catch (e) {
      setError("Could not save your mood. Please try again.");
    }
  }

  return (
    <section>
      <h2>Mood garden</h2>
      <p>How are you right now? Each check-in grows a glowing orb. Drag to look around.</p>
      {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
      <div>
        {["😞", "😕", "😐", "🙂", "😄"].map((e, i) => (
          <button key={i} type="button" onClick={() => log(i + 1)}>{e}</button>
        ))}
      </div>
      {points.length === 0 ? <p>Log your first mood to plant an orb.</p> : <MoodGarden points={points} />}
    </section>
  );
}

/* ---------- Trusted friends ---------- */
function Friends() {
  const [friends, setFriends] = useState([]);
  const [error, setError] = useState("");

  function load() {
    getJSON(`${API}/friends`)
      .then((d) => setFriends(Array.isArray(d) ? d : []))
      .catch(() => setError("Could not load your friends. Is the server running?"));
  }
  useEffect(load, []);

  async function add(name, phone) {
    const res = await apiFetch(`${API}/friends`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, phone }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || "Could not add this friend.");
    }
    load();
  }

  async function pick() {
    if (!("contacts" in navigator && "ContactsManager" in window)) {
      const name = prompt("Friend's name");
      const phone = prompt("Friend's phone number");
      if (name && phone) add(name, phone);
      return;
    }
    try {
      const picked = await navigator.contacts.select(["name", "tel"], { multiple: false });
      if (picked.length > 0) add(picked[0].name[0], picked[0].tel[0]);
    } catch (e) {
      console.log("Cancelled");
    }
  }

  async function remove(id) {
    await apiFetch(`${API}/friends/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <section>
      <h2>Your trusted friends (up to 2)</h2>
      <p>If a check-in shows you may be struggling, the app can send one gentle message to a friend, but only if you say yes.</p>
      {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
      {friends.map((f) => (
        <p key={f.id}>
          {f.name}: {f.phone} <button type="button" onClick={() => remove(f.id)}>Remove</button>
        </p>
      ))}
      {friends.length < 2 && <button type="button" onClick={pick}>Add a friend</button>}
    </section>
  );
}

/* ---------- Calming tools ---------- */
function Calm() {
  const [phase, setPhase] = useState("Ready");
  const [running, setRunning] = useState(false);
  const [gratitude, setGratitude] = useState("");
  const [saved, setSaved] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(GKEY) || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!running) return;
    const steps = [["Breathe in", 4000], ["Hold", 4000], ["Breathe out", 6000]];
    let i = 0;
    let timer;
    function next() {
      setPhase(steps[i][0]);
      timer = setTimeout(() => { i = (i + 1) % steps.length; next(); }, steps[i][1]);
    }
    next();
    return () => clearTimeout(timer);
  }, [running]);

  function saveGratitude() {
    if (!gratitude.trim()) return;
    const updated = [gratitude, ...saved];
    setSaved(updated);
    try {
      localStorage.setItem(GKEY, JSON.stringify(updated));
    } catch {}
    setGratitude("");
  }

  return (
    <section>
      <h2>Calm corner</h2>
      <h3>Breathing exercise</h3>
      <BreathingScene running={running} />
      <p className="phase">{phase}</p>
      <button type="button" onClick={() => { setRunning(!running); if (running) setPhase("Ready"); }}>
        {running ? "Stop" : "Start"}
      </button>
      <h3>Tonight I am grateful for...</h3>
      <input value={gratitude} onChange={(e) => setGratitude(e.target.value)} />
      <button type="button" onClick={saveGratitude}>Save</button>
      <ul>{saved.slice(0, 5).map((g, i) => <li key={i}>{g}</li>)}</ul>
    </section>
  );
}

/* ---------- Account: delete all data ---------- */
function Account({ onDeleted }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (busy) return;
    if (confirm !== "DELETE") { setError("Type DELETE to confirm."); return; }
    setError("");
    setBusy(true);
    try {
      const res = await apiFetch(`${API}/account`, { method: "DELETE" });
      if (res.ok) {
        try { localStorage.removeItem(GKEY); } catch {}
        onDeleted();
        return;
      }
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not delete your data. Try again.");
    } catch (e) {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  return (
    <section>
      <h2>Your data</h2>
      <h3>Delete my data</h3>
      <p>This permanently erases your check-ins, journal entries, moods and trusted friends. It can't be undone.</p>
      {!open ? (
        <button type="button" className="danger" onClick={() => setOpen(true)}>Delete my data</button>
      ) : (
        <div>
          <input placeholder="Type DELETE to confirm" value={confirm}
            onChange={(e) => setConfirm(e.target.value)} />
          {error && <p role="alert" style={{ color: "#fab1a0" }}>{error}</p>}
          <button type="button" className="danger" onClick={remove}>{busy ? "Deleting..." : "Permanently delete everything"}</button>
          <button type="button" className="link" onClick={() => { setOpen(false); setError(""); setConfirm(""); }}>Cancel</button>
        </div>
      )}
    </section>
  );
}