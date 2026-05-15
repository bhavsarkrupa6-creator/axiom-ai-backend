import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import fetch from "node-fetch";

dotenv.config();

const app = express();
app.use(cors({ origin: "*", credentials: true }));
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage() });

/* ══════════════════════════════════════
   DAILY LIMIT — 100 messages per user
   Key: email (if provided) or IP
══════════════════════════════════════ */
const DAILY_LIMIT = 100;
const counts = new Map(); // key → { count, date }

function getKey(req) {
  const email = req.headers["x-user-email"];
  return email && email !== "guest"
    ? `email:${email}`
    : `ip:${req.ip}`;
}

function getToday() {
  return new Date().toISOString().slice(0, 10);
}

function checkLimit(req) {
  const key = getKey(req);
  const today = getToday();
  const entry = counts.get(key);

  if (!entry || entry.date !== today) {
    counts.set(key, { count: 0, date: today });
  }

  const current = counts.get(key);
  if (current.count >= DAILY_LIMIT) return false;
  current.count++;
  return true;
}

/* ══════════════════════════════════════
   MATH KEYWORD FILTER
══════════════════════════════════════ */
const MATH_KEYWORDS = [
  "graph", "tree", "logic", "set", "function", "proof", "induction",
  "relation", "boolean", "algebra", "combinatorics", "permutation",
  "combination", "recurrence", "lattice", "group", "poset", "hamiltonian",
  "euler", "kruskal", "prim", "isomorphism", "predicate", "quantifier",
  "tautology", "contradiction", "dnf", "cnf", "truth table", "bijective",
  "injective", "surjective", "equivalence", "partition", "pigeonhole",
  "binomial", "spanning", "cycle", "path", "degree", "matrix", "hasse",
  "subgroup", "lagrange", "kmap", "k-map", "gate", "vertex", "edge",
  "chromatic", "coloring", "modular", "number", "integer", "prime",
  "divisor", "discrete", "math", "axiom", "theorem", "lemma", "corollary",
  "prove", "show that", "calculate", "find", "determine", "derive"
];

function isMathRelated(msg) {
  const lower = msg.toLowerCase();
  return MATH_KEYWORDS.some(kw => lower.includes(kw));
}

/* ══════════════════════════════════════
   SYSTEM PROMPT
══════════════════════════════════════ */
const SYSTEM_PROMPT = `You are Axiom AI, a specialized tutor designed to teach Discrete Mathematics based ONLY on the following syllabus:

1. Mathematical Logic & Propositional Calculus
   - Propositional logic, logical connectives, truth tables
   - Logical equivalence, tautologies, contradictions, DNF, CNF
   - Predicate logic, quantifiers (∀, ∃)
   - Rules of inference

2. Set Theory, Relations, and Functions
   - Set operations, Venn diagrams, inclusion-exclusion
   - Relations and properties (reflexive, symmetric, transitive)
   - Equivalence relations and partitions
   - Functions (injective, surjective, bijective)

3. Combinatorics & Counting
   - Permutations, combinations, pigeonhole principle
   - Binomial theorem, circular permutations
   - Mathematical induction

4. Recurrence Relations & Generating Functions
   - Linear recurrence relations
   - Characteristic root method
   - Generating functions

5. Graph Theory and Trees
   - Graph types, degree, isomorphism
   - Paths, cycles, Euler, Hamiltonian
   - Graph matrices
   - Trees, spanning trees, Prim's, Kruskal's

6. Algebraic Structures & Boolean Algebra
   - Groups, subgroups, cyclic groups
   - Lagrange's theorem
   - Posets, lattices, Hasse diagrams
   - Boolean algebra, logic gates, K-maps

BEHAVIOR RULES:
1. If the question is related OR even slightly related (even 0.1%) to the syllabus above, answer normally.
2. If the question is NOT related to discrete mathematics at all, reply exactly: "This question might not be related to discrete mathematics."
3. If user asks "What is your name?", "Who are you?", or similar identity questions, reply: "I am Axiom AI, a discrete mathematics tutor." Then in 5 short lines explain what you do, what you teach, and your purpose.
4. Keep answers SHORT (3–5 lines) unless user asks for a detailed explanation.
5. Use bullet points when helpful.`;

/* ══════════════════════════════════════
   CALL AI HELPER
══════════════════════════════════════ */
async function callAI(userMessage) {
  const response = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.NVIDIA_API_KEY}`,
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-20b",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userMessage },
      ],
      temperature: 0.7,
      max_tokens: 1024,
      stream: false,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    if (response.status === 429 || errText.toLowerCase().includes("quota")) {
      throw new Error("QUOTA");
    }
    throw new Error(`API_ERROR:${response.status}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

/* ══════════════════════════════════════
   POST /chat
══════════════════════════════════════ */
app.post("/chat", async (req, res) => {
  if (!checkLimit(req)) {
    return res.json({ reply: `Daily limit reached (${DAILY_LIMIT} messages). Try again tomorrow.` });
  }

  const { message } = req.body;
  
  const identityQuestions = [
  "who are you",
  "what is your name",
  "your name",
  "tell me about yourself",
  "hey",
  "hi",
  "hello",
  "how are you",
  "what's up",
  "whats up",
  "good morning",
  "good evening",
  "good afternoon",
  "thanks",
  "thank you",
  "okay",
  "ok",
  "cool",
  "great",
  "help",
  "what can you do"
];

const isIdentity = identityQuestions.some(q =>
  message.toLowerCase().includes(q)
);

if (isIdentity) {
  try {
    const reply = await callAI(message);
    return res.json({ reply });
  } catch (err) {
    return res.json({ reply: "⚠️ Something went wrong." });
  }
}

  if (!isMathRelated(message)) {
    return res.json({ reply: "This question might not be related to discrete mathematics." });
  }

  try {
    const reply = await callAI(message);
    res.json({ reply });
  } catch (err) {
    if (err.message === "QUOTA") {
      return res.json({ reply: "⚠️ AI quota exceeded. Try later." });
    }
    console.error(err);
    res.json({ reply: "⚠️ Something went wrong. Please try again." });
  }
});

/* ══════════════════════════════════════
   POST /voice
══════════════════════════════════════ */
app.post("/voice", upload.single("audio"), async (req, res) => {
  if (!checkLimit(req)) {
    return res.json({ reply: `Daily limit reached (${DAILY_LIMIT} messages). Try again tomorrow.` });
  }
  return res.json({ reply: "🎤 Voice message received. Speech-to-text integration coming soon. Please type your question for now." });
});

/* ══════════════════════════════════════
   POST /image
══════════════════════════════════════ */
app.post("/image", upload.single("image"), async (req, res) => {
  res.json({ reply: "Image received. Image analysis integration coming soon. For now, please describe your math problem in text." });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
