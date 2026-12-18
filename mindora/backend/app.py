import hashlib
import math
import os
import re
from collections import Counter
from datetime import date, datetime
from itertools import count
from flask import Flask, jsonify, request
from flask_cors import CORS

app = Flask(__name__)
CORS(
    app,
    origins=[
        "http://localhost:5173",
        r"http://localhost:\d+",
        r"http://127\.0\.0\.1:\d+",
    ],
    supports_credentials=True,
)
# ---------- Trusted knowledge base ----------
# Replace or extend these with guidance from sources you trust,
# such as WHO, Tele-MANAS or a counsellor you work with.

KNOWLEDGE_BASE = [
    {
        "id": "breathing",
        "title": "Slow breathing for anxiety",
        "text": "Slow breathing can calm the body when you feel anxious or panicky. "
                "Breathe in through the nose for 4 seconds, hold for 4 seconds, and "
                "breathe out slowly for 6 seconds. Repeat for 2 to 5 minutes. If you "
                "feel dizzy, return to normal breathing.",
    },
    {
        "id": "grounding",
        "title": "5-4-3-2-1 grounding",
        "text": "Grounding brings attention back to the present when thoughts race. "
                "Name 5 things you can see, 4 things you can touch, 3 things you can "
                "hear, 2 things you can smell and 1 thing you can taste.",
    },
    {
        "id": "sleep",
        "title": "Better sleep habits",
        "text": "For trouble sleeping, keep a regular bedtime and wake time, avoid "
                "screens and caffeine late in the day, keep the room dark and cool, "
                "and write down worries earlier in the evening so they do not follow "
                "you to bed. If sleep problems last for weeks, speak to a doctor.",
    },
    {
        "id": "low_mood",
        "title": "Small steps when mood is low",
        "text": "When mood is low, big goals feel impossible. Pick one very small step: "
                "a glass of water, a short walk, a shower, or a message to a friend. "
                "Morning sunlight and light movement can help. Low mood that lasts "
                "more than two weeks is a good reason to talk to a doctor or counsellor.",
    },
    {
        "id": "talk",
        "title": "Talking to someone you trust",
        "text": "Sharing how you feel with a friend, family member, teacher or "
                "counsellor can lighten the load. You do not need perfect words. "
                "You can say: I have been having a hard time and I would like you "
                "to listen.",
    },
    {
        "id": "worry_time",
        "title": "Managing constant worry",
        "text": "If worries keep looping, set aside 10 minutes a day as worry time. "
                "Write every worry down, then mark which ones you can act on. Pick "
                "one small action for those, and let the rest wait until tomorrow.",
    },
    {
        "id": "stress_study",
        "title": "Stress from study or work",
        "text": "For stress from exams or work, break tasks into small pieces, study "
                "in 25 minute blocks with 5 minute breaks, sleep properly, and eat "
                "regular meals. Talk to a teacher or manager if the load is too much.",
    },
    {
        "id": "loneliness",
        "title": "Feeling lonely",
        "text": "Loneliness is common and it can change. Try one small contact a day, "
                "such as a message, a call, or joining a class, club or online "
                "community around something you enjoy.",
    },
    {
        "id": "professional_help",
        "title": "When to get professional help",
        "text": "Please see a doctor, psychiatrist or counsellor if feelings last "
                "more than two weeks, affect daily life, or feel too heavy to manage "
                "alone. In India, Tele-MANAS (14416) offers "
                "free mental health support.",
    },
]

STOPWORDS = {
    "the", "a", "an", "and", "or", "to", "of", "in", "on", "is", "it", "i", "my",
    "me", "am", "are", "was", "for", "with", "that", "this", "so", "be", "have",
    "has", "do", "you", "can", "your", "at", "as", "but", "not", "how", "what",
}


def tokenize(text):
    words = re.findall(r"[a-z0-9]+", text.lower())
    return [w for w in words if w not in STOPWORDS and len(w) > 1]


# ---------- Build the TF-IDF index once, when the server starts ----------

DOC_TOKENS = [
    tokenize(d["title"] + " " + d["text"])
    for d in KNOWLEDGE_BASE
]

DOC_COUNT = len(KNOWLEDGE_BASE)
DOC_FREQ = Counter()

for tokens in DOC_TOKENS:
    for term in set(tokens):
        DOC_FREQ[term] += 1


def idf(term):
    return math.log(
        (DOC_COUNT + 1) / (DOC_FREQ.get(term, 0) + 1)
    ) + 1


def vectorise(tokens):
    counts = Counter(tokens)
    total = max(len(tokens), 1)

    return {
        t: (c / total) * idf(t)
        for t, c in counts.items()
    }


DOC_VECTORS = [vectorise(t) for t in DOC_TOKENS]


def cosine(a, b):
    common = set(a) & set(b)
    dot = sum(a[t] * b[t] for t in common)

    norm_a = math.sqrt(sum(v * v for v in a.values()))
    norm_b = math.sqrt(sum(v * v for v in b.values()))

    if norm_a == 0 or norm_b == 0:
        return 0.0

    return dot / (norm_a * norm_b)


def retrieve_tfidf(query, top_k=3, min_score=0.05):
    q_vec = vectorise(tokenize(query))
    scored = []

    for doc, vec in zip(KNOWLEDGE_BASE, DOC_VECTORS):
        score = cosine(q_vec, vec)

        if score >= min_score:
            scored.append((score, doc))

    scored.sort(key=lambda x: x[0], reverse=True)

    return [
        {"score": round(s, 3), **d}
        for s, d in scored[:top_k]
    ]


# ---------- Vector search with Qdrant ----------

COLLECTION = "mindora_notes"
EMBED_MODEL = "BAAI/bge-small-en-v1.5"

VECTOR_MIN_SCORE = float(
    os.environ.get("MINDORA_MIN_SCORE", "0.45")
)

_client = None
_embedder = None


def _start_vector_search():
    global _client, _embedder

    if os.environ.get("MINDORA_VECTOR", "on") == "off":
        print(
            "[Mindora] Chat search: keyword search "
            "(vector search turned off)"
        )
        return

    try:
        from fastembed import TextEmbedding
        from qdrant_client import QdrantClient, models

        url = os.environ.get("QDRANT_URL")

        if url:
            client = QdrantClient(
                url=url,
                api_key=os.environ.get("QDRANT_API_KEY")
            )
            where = "Qdrant Cloud"
        else:
            base = os.environ.get(
                "MINDORA_DATA_DIR",
                os.path.dirname(os.path.abspath(__file__))
            )

            client = QdrantClient(
                path=os.path.join(base, "qdrant_data")
            )
            where = "local Qdrant folder"

        embedder = TextEmbedding(EMBED_MODEL)

        texts = [
            d["title"] + ". " + d["text"]
            for d in KNOWLEDGE_BASE
        ]

        fingerprint = hashlib.sha256(
            "|".join(texts).encode()
        ).hexdigest()[:16]

        # Re-index only when the notes changed
        need_index = True

        if client.collection_exists(COLLECTION):
            found = client.retrieve(COLLECTION, ids=[0])

            need_index = (
                not found
                or found[0].payload.get("fp") != fingerprint
            )

        if need_index:
            if client.collection_exists(COLLECTION):
                client.delete_collection(COLLECTION)

            client.create_collection(
                COLLECTION,
                vectors_config=models.VectorParams(
                    size=384,
                    distance=models.Distance.COSINE
                )
            )

            vectors = [
                v.tolist()
                for v in embedder.embed(texts)
            ]

            client.upsert(
                COLLECTION,
                points=[
                    models.PointStruct(
                        id=i,
                        vector=vectors[i],
                        payload={
                            "fp": fingerprint,
                            **KNOWLEDGE_BASE[i]
                        }
                    )
                    for i in range(len(KNOWLEDGE_BASE))
                ]
            )

        _client, _embedder = client, embedder

        print(
            f"[Mindora] Chat search: Qdrant vector search ({where})"
        )

    except Exception as e:
        print(
            f"[Mindora] Chat search: built-in keyword search ({e})"
        )


def retrieve(query, top_k=3, min_score=None):
    if _client is not None:
        try:
            vec = next(
                iter(_embedder.embed([query]))
            ).tolist()

            hits = _client.query_points(
                COLLECTION,
                query=vec,
                limit=top_k
            ).points

            floor = (
                VECTOR_MIN_SCORE
                if min_score is None
                else min_score
            )

            return [
                {
                    "score": round(h.score, 3),
                    "id": h.payload["id"],
                    "title": h.payload["title"],
                    "text": h.payload["text"]
                }
                for h in hits
                if h.score >= floor
            ]

        except Exception as e:
            print(
                "Vector search failed, using keyword search:",
                e
            )

    return retrieve_tfidf(
        query,
        top_k,
        0.05 if min_score is None else min_score
    )


_start_vector_search()


# ---------- Answer generation ----------

SYSTEM_PROMPT = (
    "You are a kind, calm support assistant inside a wellbeing app. "
    "Answer ONLY using the reference notes provided. If the notes do not cover "
    "the question, say so gently and suggest talking to a trusted person or a "
    "counsellor. Never diagnose, never give medical or medication advice, and "
    "never claim to be a therapist. Keep the reply under 120 words, warm and "
    "simple. If the user seems to be in danger, tell them to contact a helpline "
    "or local emergency number."
)


def fallback_answer(chunks):
    if not chunks:
        return (
            "I am not sure I have a good tip for that. Talking to someone you "
            "trust or a counsellor can really help."
        )

    lines = ["Here are some notes that may help:"]

    for c in chunks[:2]:
        lines.append(f"{c['title']}: {c['text']}")

    return "\n\n".join(lines)


def generate_answer(message, chunks):
    api_key = os.environ.get("ANTHROPIC_API_KEY")

    if not api_key or not chunks:
        return fallback_answer(chunks)

    try:
        import anthropic

        client = anthropic.Anthropic(api_key=api_key)

        notes = "\n\n".join(
            f"[{c['title']}]\n{c['text']}"
            for c in chunks
        )

        response = client.messages.create(
            model="claude-sonnet-5-5",
            max_tokens=400,
            system=SYSTEM_PROMPT,
            messages=[
                {
                    "role": "user",
                    "content": (
                        f"Reference notes:\n{notes}\n\n"
                        f"User message:\n{message}"
                    ),
                }
            ],
        )

        return response.content[0].text

    except Exception as e:
        print("AI call failed, using fallback:", e)
        return fallback_answer(chunks)


PHQ9_QUESTIONS = [
    "Little interest or pleasure in doing things",
    "Feeling down, depressed, or hopeless",
    "Trouble falling or staying asleep, or sleeping too much",
    "Feeling tired or having little energy",
    "Poor appetite or overeating",
    "Feeling bad about yourself, or that you are a failure",
    "Trouble concentrating on things",
    "Moving or speaking slowly, or being unusually fidgety",
    "Thoughts that you would be better off dead or of hurting yourself",
]

checkins = []
journal_entries = []
moods = []
friends = []
friend_ids = count(1)


def current_streak():
    dates = {entry["date"] for entry in checkins}
    streak = 0
    today = date.today()

    while today.isoformat() in dates:
        streak += 1
        today = date.fromordinal(today.toordinal() - 1)

    return streak


def crisis_details():
    return {
        "helplines": [
            {"name": "Tele-MANAS", "country": "India", "number": "14416"},
            {"name": "988 Suicide & Crisis Lifeline", "country": "USA", "number": "988"},
        ],
        "friends": friends,
    }


@app.get("/api/phq9/questions")
def get_phq9_questions():
    return jsonify(PHQ9_QUESTIONS)


@app.post("/api/phq9")
def submit_phq9():
    data = request.get_json(silent=True) or {}
    answers = data.get("answers")
    if (
        not isinstance(answers, list)
        or len(answers) != len(PHQ9_QUESTIONS)
        or any(type(answer) is not int or answer < 0 or answer > 3 for answer in answers)
    ):
        return jsonify({"error": "Provide nine answers from 0 to 3."}), 400

    score = sum(answers)
    severity = (
        "minimal" if score <= 4 else
        "mild" if score <= 9 else
        "moderate" if score <= 14 else
        "moderately severe" if score <= 19 else
        "severe"
    )
    checkin = {
        "date": datetime.now().astimezone().date().isoformat(),
        "score": score,
        "severity": severity,
    }
    checkins.append(checkin)
    result = {"checkin": checkin, "streak": current_streak()}
    if answers[8] > 0:
        result.update(crisis_details())
    return jsonify(result), 201


@app.route("/api/journal", methods=["GET", "POST"])
def journal():
    if request.method == "GET":
        return jsonify(journal_entries)

    data = request.get_json(silent=True) or {}
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        return jsonify({"error": "Journal text is required."}), 400

    entry = {
        "id": len(journal_entries) + 1,
        "time": datetime.now().astimezone().isoformat(),
        "mood": "neutral",
        "text": text.strip(),
    }
    journal_entries.append(entry)
    return jsonify({"entry": entry, "streak": current_streak()}), 201


@app.get("/api/history")
def get_history():
    return jsonify({
        "checkins": checkins,
        "streak": current_streak(),
        "points": moods,
    })


@app.route("/api/friends", methods=["GET", "POST"])
def manage_friends():
    if request.method == "GET":
        return jsonify(friends)

    data = request.get_json(silent=True) or {}
    name = data.get("name")
    phone = data.get("phone")
    if not isinstance(name, str) or not name.strip() or not isinstance(phone, str) or not phone.strip():
        return jsonify({"error": "A name and phone number are required."}), 400
    if len(friends) >= 2:
        return jsonify({"error": "You can save up to two trusted friends."}), 400

    friend = {
        "id": next(friend_ids),
        "name": name.strip(),
        "phone": phone.strip(),
    }
    friends.append(friend)
    return jsonify(friend), 201


@app.delete("/api/friends/<int:friend_id>")
def delete_friend(friend_id):
    friend = next((item for item in friends if item["id"] == friend_id), None)
    if friend is None:
        return jsonify({"error": "Friend not found."}), 404
    friends.remove(friend)
    return "", 204


@app.post("/api/friends/<int:friend_id>/message")
def message_friend(friend_id):
    if not any(item["id"] == friend_id for item in friends):
        return jsonify({"error": "Friend not found."}), 404
    return jsonify({"error": "Message delivery is not configured."}), 503


@app.post("/api/mood")
def log_mood():
    data = request.get_json(silent=True) or {}
    value = data.get("value")
    if type(value) is not int or not 1 <= value <= 5:
        return jsonify({"error": "Mood value must be an integer from 1 to 5."}), 400
    point = {
        "id": len(moods) + 1,
        "time": datetime.now().astimezone().isoformat(),
        "value": value,
    }
    moods.append(point)
    return jsonify(point), 201


@app.post("/api/chat")
def chat():
    data = request.get_json(silent=True) or {}
    message = data.get("message")
    if not isinstance(message, str) or not message.strip():
        return jsonify({"error": "A message is required."}), 400

    chunks = retrieve(message.strip())
    result = {
        "reply": generate_answer(message.strip(), chunks),
        "sources": [chunk["title"] for chunk in chunks],
    }
    return jsonify(result)


@app.delete("/api/account")
def delete_account_data():
    data = request.get_json(silent=True) or {}
    if data.get("confirm") != "DELETE":
        return jsonify({"error": "Confirmation is required."}), 400
    checkins.clear()
    journal_entries.clear()
    moods.clear()
    friends.clear()
    return jsonify({"ok": True})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, debug=True)