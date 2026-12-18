import { useRef, useState, useEffect } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Stars, Float, OrbitControls, Html } from "@react-three/drei";

const MOOD_COLORS = {
  good: "#55efc4",
  neutral: "#a29bfe",
  low: "#74b9ff",
  crisis: "#fab1a0"
};

const SOUND_SLOTS = ["rain", "forest", "ocean"];
const FADE_MS = 500;

// 14s cycle matching the breathing guide: in 4s, hold 4s, out 6s
function breathScale(c) {
  if (c < 4) return 0.8 + 0.5 * (c / 4);
  if (c < 8) return 1.3;
  return 1.3 - 0.5 * ((c - 8) / 6);
}

function Orb({ color, size = 1.2, breathe = false, running = false }) {
  const ref = useRef();
  const start = useRef(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    ref.current.rotation.y = t * 0.2;
    let s = 1 + Math.sin(t) * 0.04;

    if (breathe) {
      if (running) {
        if (start.current === null) start.current = t;
        s = breathScale((t - start.current) % 14);
      } else {
        start.current = null;
        s = 1;
      }
    }

    ref.current.scale.setScalar(s * size);
  });

  return (
    <mesh ref={ref}>
      <icosahedronGeometry args={[1, 3]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.5}
        roughness={0.3}
      />
    </mesh>
  );
}

export function Background({ mood }) {
  return (
    <div className="bg3d">
      <Canvas camera={{ position: [0, 0, 6] }}>
        <ambientLight intensity={0.6} />
        <pointLight position={[5, 5, 5]} intensity={40} />
        <Stars radius={60} depth={40} count={1500} factor={3} fade speed={0.6} />
        <Float speed={1.5} floatIntensity={1.5}>
          <Orb color={MOOD_COLORS[mood] || MOOD_COLORS.neutral} size={1.4} />
        </Float>
      </Canvas>
    </div>
  );
}

export function BreathingScene({ running }) {
  return (
    <div className="scene">
      <Canvas camera={{ position: [0, 0, 4] }}>
        <ambientLight intensity={0.7} />
        <pointLight position={[3, 3, 3]} intensity={30} />
        <Orb color="#a29bfe" size={1} breathe running={running} />
      </Canvas>
    </div>
  );
}

// value -> 0 (low) .. 1 (good)
function normalise(p) {
  if (p.kind === "PHQ-9") return 1 - p.value / 27;
  if (p.kind === "Mood") return (p.value - 1) / 4;
  return Math.min(1, Math.max(0, 0.5 + p.value / 6));
}

export function MoodGarden({ points }) {
  const n = points.length;

  return (
    <div className="scene tall">
      <Canvas camera={{ position: [0, 1, 7] }}>
        <ambientLight intensity={0.7} />
        <pointLight position={[4, 5, 4]} intensity={40} />
        <OrbitControls enablePan={false} />
        {points.map((p, i) => (
          <GardenOrb key={i} p={p} i={i} n={n} />
        ))}
      </Canvas>
    </div>
  );
}

function GardenOrb({ p, i, n }) {
  const [hover, setHover] = useState(false);
  const m = normalise(p);
  const color = `hsl(${10 + m * 140}, 70%, 60%)`;
  const pos = [
    (i - (n - 1) / 2) * 0.7,
    (m - 0.5) * 3,
    Math.sin(i * 1.7) * 1.5
  ];

  return (
    <Float speed={2} floatIntensity={0.6}>
      <mesh
        position={pos}
        onPointerOver={() => setHover(true)}
        onPointerOut={() => setHover(false)}
      >
        <sphereGeometry args={[0.25 + m * 0.15, 24, 24]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.6}
        />
        {hover && (
          <Html center distanceFactor={8}>
            <div className="tip">
              {p.kind}: {p.value}
              <br />
              {new Date(p.time).toLocaleDateString()}
            </div>
          </Html>
        )}
      </mesh>
    </Float>
  );
}

export function Ambient() {
  const [activeSlot, setActiveSlot] = useState("off"); // "off" | "rain" | "forest" | "ocean"
  const [vol, setVol] = useState(0.5);
  const [tracks, setTracks] = useState({
    rain: { url: null, name: "" },
    forest: { url: null, name: "" },
    ocean: { url: null, name: "" },
  });

  const rainInputRef = useRef(null);
  const forestInputRef = useRef(null);
  const oceanInputRef = useRef(null);

  const inputMap = {
    rain: rainInputRef,
    forest: forestInputRef,
    ocean: oceanInputRef,
  };

  const audioRef = useRef(null);
  const fadeTimerRef = useRef(null);
  const tracksRef = useRef(tracks);
  const volRef = useRef(vol);

  tracksRef.current = tracks;
  volRef.current = vol;

  const activeUrl = activeSlot === "off" ? null : tracks[activeSlot]?.url;

  useEffect(() => {
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.volume = Math.max(0, Math.min(1, vol * 0.3));
    }
  }, [vol]);

  useEffect(() => {
    const clearFade = () => {
      if (fadeTimerRef.current) {
        clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
    };

    const fadeVolume = (audio, from, to, durationMs, onComplete) => {
      clearFade();
      const steps = 20;
      const stepTime = Math.max(durationMs / steps, 15);
      let currentStep = 0;
      audio.volume = Math.max(0, Math.min(1, from));

      fadeTimerRef.current = setInterval(() => {
        currentStep += 1;
        const progress = Math.min(currentStep / steps, 1);
        const nextVol = from + (to - from) * progress;
        audio.volume = Math.max(0, Math.min(1, nextVol));

        if (progress >= 1) {
          clearFade();
          if (onComplete) onComplete();
        }
      }, stepTime);
    };

    const currentAudio = audioRef.current;

    if (activeSlot === "off" || !activeUrl) {
      if (currentAudio && !currentAudio.paused) {
        fadeVolume(currentAudio, currentAudio.volume, 0, FADE_MS, () => {
          currentAudio.pause();
          currentAudio.currentTime = 0;
        });
      }
      return clearFade;
    }

    const targetVolume = Math.max(0, Math.min(1, volRef.current * 0.3));

    const startTrack = () => {
      const nextAudio = new Audio(activeUrl);
      nextAudio.loop = true;
      nextAudio.volume = 0;
      audioRef.current = nextAudio;

      nextAudio
        .play()
        .then(() => {
          fadeVolume(nextAudio, 0, targetVolume, FADE_MS);
        })
        .catch((err) => {
          console.error("Ambient audio playback failed:", err);
        });
    };

    if (currentAudio && !currentAudio.paused) {
      fadeVolume(currentAudio, currentAudio.volume, 0, FADE_MS, () => {
        currentAudio.pause();
        currentAudio.currentTime = 0;
        startTrack();
      });
    } else {
      startTrack();
    }

    return clearFade;
  }, [activeSlot, activeUrl]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current) clearInterval(fadeTimerRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      Object.values(tracksRef.current).forEach((item) => {
        if (item.url) URL.revokeObjectURL(item.url);
      });
    };
  }, []);

  const openPicker = (slot) => {
    inputMap[slot]?.current?.click();
  };

  const handleFileChange = (slot, event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const nextUrl = URL.createObjectURL(file);

    setTracks((prev) => {
      if (prev[slot]?.url) {
        URL.revokeObjectURL(prev[slot].url);
      }
      return {
        ...prev,
        [slot]: {
          url: nextUrl,
          name: file.name,
        },
      };
    });

    setActiveSlot(slot);
    event.target.value = "";
  };

  const handleSlotClick = (slot) => {
    if (tracks[slot]?.url) {
      setActiveSlot(slot);
    } else {
      openPicker(slot);
    }
  };

  return (
    <div className="ambient">
      Sound:
      <button
        type="button"
        className={activeSlot === "off" ? "active" : ""}
        onClick={() => setActiveSlot("off")}
      >
        off
      </button>

      {SOUND_SLOTS.map((slot) => {
        const track = tracks[slot];
        const hasAudio = Boolean(track?.url);

        return (
          <span
            key={slot}
            style={{ display: "inline-flex", gap: "4px", alignItems: "center" }}
          >
            <button
              type="button"
              className={activeSlot === slot ? "active" : ""}
              onClick={() => handleSlotClick(slot)}
            >
              {hasAudio ? track.name : slot}
            </button>

            {hasAudio && (
              <button
                type="button"
                onClick={() => openPicker(slot)}
                title={`Replace ${slot} audio`}
              >
                replace
              </button>
            )}
          </span>
        );
      })}

      <input
        ref={rainInputRef}
        type="file"
        accept="audio/*"
        onChange={(e) => handleFileChange("rain", e)}
        style={{ display: "none" }}
      />
      <input
        ref={forestInputRef}
        type="file"
        accept="audio/*"
        onChange={(e) => handleFileChange("forest", e)}
        style={{ display: "none" }}
      />
      <input
        ref={oceanInputRef}
        type="file"
        accept="audio/*"
        onChange={(e) => handleFileChange("ocean", e)}
        style={{ display: "none" }}
      />

      {activeSlot !== "off" && (
        <label>
          Volume
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={vol}
            onChange={(e) => setVol(Number(e.target.value))}
          />
        </label>
      )}
    </div>
  );
}

const AFFIRMATIONS = [
  "You are doing better than you think.",
  "Small steps still count as progress.",
  "It is okay to rest.",
  "Your feelings are valid.",
  "You do not have to do everything today.",
  "Asking for help is a strength.",
  "This moment will pass.",
  "Be as kind to yourself as you are to a friend.",
  "One breath at a time is enough.",
  "You are not alone.",
];

export function Affirmation() {
  const day = Math.floor(Date.now() / 86400000);
  return <p className="affirm">✨ {AFFIRMATIONS[day % AFFIRMATIONS.length]}</p>;
}