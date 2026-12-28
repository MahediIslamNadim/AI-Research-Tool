# AI Research Tool

A Perplexity-style AI research assistant built with Next.js 14, TypeScript, and Tailwind CSS. It runs a multi-step agentic search pipeline with Server-Sent Events (SSE) streaming, real-time web search via Tavily, and tiered LLM routing via OpenRouter for query decomposition, contradiction verification, and final answer synthesis.

## Features

- **Multi-Step Agentic Pipeline**: Tracks and streams research progress across distinct phases (`searching`, `reading`, `writing`, `verifying`, `done`).
- **Tiered LLM Routing (OpenRouter)**: Routes each pipeline stage to an appropriately sized model to balance latency, cost, and synthesis quality.
- **Deep Web Search (Tavily)**: Performs advanced web search (`searchDepth: "advanced"`) with raw page content extraction and source attribution.
- **Fact & Contradiction Verification**: Dedicated verification pass flags potential contradictions (`hasContradictions`) and attaches `verificationNotes`.
- **Dark-Theme Streaming UI**: Clean black-theme chat interface with real-time streamed answers (`AnswerStream`, `MessageList`, `ChatInput`).

## Architecture & Model Routing

| Pipeline Stage | Provider | Configured Model / Setting |
| :--- | :--- | :--- |
| **Query Decomposition** | OpenRouter (`cheap`) | `nvidia/nemotron-3-super-120b-a12b:free` |
| **Web Search & Reading** | Tavily | `searchDepth: "advanced"`, `maxResults: 8`, `includeRawContent: true` |
| **Verification** | OpenRouter (`mid`) | `google/gemma-4-31b-it:free` |
| **Final Synthesis** | OpenRouter (`strong`) | `openrouter/owl-alpha` |

## Tech Stack

- **Framework**: Next.js `14.2.35` (App Router)
- **Language**: TypeScript `5`
- **UI & Styling**: React `18`, Tailwind CSS `3.4`
- **Runtime**: Node.js `22.x` (`.nvmrc` pinned to `22.23.0`)
- **AI & Search APIs**: OpenRouter API, Tavily Search API

## Project Structure

```text
AI-Research-Tool/
├── app/
│   ├── api/
│   │   ├── health/        # Health check endpoint
│   │   ├── research/      # Main SSE research pipeline endpoint
│   │   └── test/          # API test endpoint
│   ├── fonts/             # Local web fonts
│   ├── globals.css        # Global Tailwind styles & theme
│   ├── layout.tsx         # Root application layout
│   └── page.tsx           # Main research interface
├── components/
│   ├── AnswerStream.tsx   # Streaming answer renderer
│   ├── ChatInput.tsx      # Query input bar
│   └── MessageList.tsx    # Conversation & phase status display
├── lib/
│   ├── openrouter.ts      # Tiered OpenRouter API client
│   ├── tavily.ts          # Tavily web search client
│   └── types.ts           # Shared TypeScript interfaces
├── supabase/
│   └── config.toml        # Supabase local configuration
├── .env.example           # Environment variable template
├── .nvmrc                 # Node.js version specification
├── next.config.mjs        # Next.js configuration
├── vercel.json            # Vercel deployment configuration
└── LICENSE                # MIT License
```

## Getting Started

### Prerequisites

- **Node.js `22.x`** (if using `nvm`, run `nvm use`)
- An [OpenRouter API key](https://openrouter.ai/keys)
- A [Tavily API key](https://app.tavily.com/home)

### 1. Clone the repository

```bash
git clone https://github.com/MahediIslamNadim/AI-Research-Tool.git
cd AI-Research-Tool
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Copy `.env.example` to `.env.local` and fill in your API keys:

```bash
cp .env.example .env.local
```

```env
OPENROUTER_API_KEY=your_openrouter_api_key_here
TAVILY_API_KEY=your_tavily_api_key_here
```

### 4. Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the local Next.js development server |
| `npm run build` | Build the production application |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint checks |

## Deployment

This project includes `vercel.json` for deployment on [Vercel](https://vercel.com/). Add `OPENROUTER_API_KEY` and `TAVILY_API_KEY` to your Vercel project's **Environment Variables** before deploying.

## License

This project is licensed under the MIT License — see the [LICENSE](./LICENSE) file for details.
