# UBL Helpdesk Chatbot

An HR helpdesk chatbot for UBL employees, answering questions about HR policies,
employee benefits, leave, and offboarding from UBL's official HR documents. Built
with Next.js (App Router, TypeScript) + Tailwind + shadcn/ui + lucide-react.
ChatGPT-style UI with streaming text responses and a full-duplex
**speech-to-speech** voice mode (no STT/TTS round-trip). No database, no
persistence — chat history lives only in React state and resets on refresh.

The knowledge base is a Gemini-embedded RAG index built from the source documents
in `HR Helpdesk/` (Word + PDF, including scanned PDFs recovered via Gemini Vision
OCR). Everything — embeddings, chat, voice, and OCR — runs on Gemini; no OpenAI
key is required.

## How it works

### Text chat

- **`/api/chat`** — caps history to the last ~12 turns, embeds the latest user
  message with the same model that built the index (`gemini-embedding-001`), does
  cosine similarity against a precomputed `data/embeddings.json`, takes the top-k
  matches above a `0.75` threshold, and injects them as context only when
  something clears the bar. It then streams the completion (`gemini-flash-latest`,
  streaming) back as a `ReadableStream` for a token-by-token typing effect.
  Embeddings are loaded once at module init, not per request. (An OpenAI path
  still exists behind the same interface, but Gemini is the default.)

### Building the knowledge base

The pipeline turns the raw HR documents into the embedded index:

1. **`scripts/extract_knowledge.py`** — converts the Word files and the
   text-based `HR Handbook.pdf` into structured markdown in `data/knowledge/`
   (preserving headings, Q&A structure, and tables), and rasterizes the scanned
   `UBL Employee Benefits E-Book` pages to PNGs for OCR. `HR FAQs.pdf` is skipped
   because it's a scanned copy of the same content already in `FAQS FINAL FILE.DOCX`.
   Needs `python-docx` and `PyMuPDF` (`pip install python-docx pymupdf`).
2. **`scripts/ocr-benefits.mjs`** — transcribes the benefits page images to
   markdown with **Gemini Vision** (`gemini-flash-latest`).
3. **`scripts/build-embeddings.mjs`** — heading/Q&A-aware chunking of
   `data/knowledge/*.md` (a single FAQ or subsection is never split; each chunk is
   prefixed with its heading trail), embeds each chunk, and writes
   `data/embeddings.json`. Defaults to Gemini; pass `openai` to switch.

### Voice mode (speech-to-speech)

Voice is true audio-to-audio — mic audio in, model audio out, no intermediate
transcribe/synthesize step. Pick the provider in the ⚙ settings menu (persisted
to `localStorage`):

- **OpenAI** → OpenAI Realtime API (voice-to-voice over WebSocket).
- **Gemini** → Gemini Live API (native audio-to-audio over WebSocket).

Both sit behind one interface so the UI never knows which is active:

```
VoiceTransport   connect / sendAudio / close + onAudio / onSpeakingStart / …
   ├── OpenAIRealtimeTransport   lib/voice/openai-realtime.ts
   └── GeminiLiveTransport       lib/voice/gemini-live.ts
RealtimeVoiceSession   wires a transport to the browser mic/speakers (audio-io.ts)
createVoiceSession(provider, handlers)   the only entry point the UI calls
```

The browser connects with a short-lived **ephemeral token** minted server-side,
never the raw API key:

- **`/api/voice/openai-token`** — mints an OpenAI Realtime client secret.
- **`/api/voice/gemini-token`** — mints a single-use Gemini Live auth token.

While a session is active the text view is replaced by an animated orb that
breathes when listening and swells with the assistant's voice when speaking.

## Setup

```bash
npm install
pip install python-docx pymupdf     # for the extraction step only
cp .env.local.example .env.local    # add GEMINI_API_KEY (OPENAI_API_KEY optional)

# Rebuild the knowledge base from HR Helpdesk/ (only needed when the docs change):
python scripts/extract_knowledge.py # docs -> data/knowledge/*.md (+ render benefits pages)
node scripts/ocr-benefits.mjs       # Gemini Vision OCR of the scanned benefits e-book
npm run build-embeddings            # generates data/embeddings.json (needs GEMINI_API_KEY)

npm run dev
```

Open http://localhost:3000. Voice mode needs a secure context for mic access —
`localhost` counts; on a LAN IP you'd need HTTPS. Configure whichever provider
key(s) you want; each works independently.

## Editing the knowledge base

To change what the bot knows, either edit the generated Markdown in
`data/knowledge/` directly, or update the source files in `HR Helpdesk/` and
re-run `python scripts/extract_knowledge.py` (plus `node scripts/ocr-benefits.mjs`
if the benefits e-book changed). Then re-run `npm run build-embeddings`. The chat
route picks up the new `embeddings.json` on the next server start.

## Structure

```
app/
  api/chat/route.ts               RAG + streaming completion
  api/voice/openai-token/route.ts mint OpenAI Realtime ephemeral secret
  api/voice/gemini-token/route.ts mint Gemini Live ephemeral token
  page.tsx, layout.tsx            UI shell
components/
  chat.tsx                 chat container (state, streaming, voice launch)
  chat-message.tsx         message bubble
  settings-menu.tsx        voice-provider chooser
  voice-overlay.tsx        animated speaking/listening orb
  ui/button.tsx            shadcn button
lib/
  openai.ts                lazy OpenAI client + model ids
  embeddings.ts            load / cosine similarity / retrieve
  use-settings.ts          persisted voice-provider preference
  use-voice-session.ts     React hook driving a voice session
  voice/
    types.ts               VoiceTransport / VoiceSession interfaces
    audio-io.ts            mic capture + PCM playback + levels
    encoding.ts            PCM16 <-> base64
    openai-realtime.ts     OpenAI Realtime transport
    gemini-live.ts         Gemini Live transport
    session.ts             wires transport to audio + createVoiceSession()
scripts/
  extract_knowledge.py     HR Helpdesk docs -> data/knowledge/*.md (+ render PDF pages)
  ocr-benefits.mjs         Gemini Vision OCR of the scanned benefits e-book
  build-embeddings.mjs     chunk + embed data/knowledge -> data/embeddings.json
HR Helpdesk/*.docx,*.pdf   original HR source documents
data/knowledge/*.md        generated markdown knowledge base
data/embeddings.json       generated Gemini embedding index
```
