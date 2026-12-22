### Project Overview: MUG

MUG is a web-based rhythm game featuring real-time multiplayer capabilities. The project is structured as a monorepo using **Bun** as the runtime.

### Tech Stack

- **Frontend:** SvelteKit (Svelte 5 Runes) for the web interface.
- **Backend:** A custom WebSocket server named "Bancho" handles matchmaking and real-time state.
- **Database:** PostgreSQL with Drizzle ORM and Redis.
- **Engine:** PixiJS drive the visual rendering and audio timing.
- **Communication:** ORPC is used for RPC calls, and ArkType handles strict schema validation for WebSocket packets.

### Architecture & Folder Structure

The codebase separates concerns between applications and shared packages:

- **`apps/web`:** Contains the SvelteKit frontend, UI components (e.g., `SongWheel`, `GameSession`), and "Thin Controller" RPCs.
- **`apps/bancho`:** The dedicated WebSocket server for room management and game synchronization.
- **`packages/`:** Houses shared resources to ensure a "Source of Truth":
  - **`contract`:** Shared ArkType schemas for networking.
  - **`db`:** Database schemas and shared actions.
  - **`engine`:** Core game logic, hit detection, and clock management.

### Key Development Guidelines

1.  **Synchronization:** Multiplayer relies on a strict "Loading Gate" handshake. The server waits for all clients to report `client_ready` (audio loaded) before broadcasting the start signal to prevent desync.
2.  **Game Loop:** The game loop uses a hybrid end-condition. It detects natural audio completion but includes a fallback (Chart Time + Buffer) to prevent the game from freezing if audio events fail.
3.  **Component Reuse:** Logic is extracted into reusable components (e.g., `GameSession`) that handle input and rendering agnostically, allowing the same code to drive both Solo and Multiplayer modes.
4.  **Strict Typing:** Network packets must be strictly defined with discriminated unions; generic `unknown` payloads are avoided.

### Visual Identity & Design Guidelines (Modern Neo-Skeuomorphism × Teenage Engineering)

MUG is a **playable musical instrument and rhythm game**, never a generic SaaS dashboard. Every studio tool, HUD, and interactive surface must feel like precision modern audio hardware (inspired by **Teenage Engineering OP-1 / OP-XY / Field**, **Dieter Rams / Braun**, and **Rocksmith**):

1.  **Tactile Hardware Surfaces, Never Flat SaaS Cards:**
    - Use bead-blasted anodized aluminum / matte titanium-graphite chassis layers (`#14161a` to `#1e2026`), 1px machined top highlights (`inset 0 1px 0 rgba(255,255,255,0.08)`), deep recessed wells (`inset 0 2px 8px rgba(0,0,0,0.7)`), subtle micro-grain surface texture, and industrial laser-etched micro-labels (`MUG // TONE-01`, `48KHZ`).
    - Avoid generic `bg-zinc-900 rounded-2xl border-zinc-800` SaaS boxes and default browser `<input type="range">` or `<select>` controls where tactile hardware controls belong.
2.  **Signature Industrial Color System:**
    - **Chassis Neutral:** Matte obsidian (`#0c0d10`), anodized graphite (`#17191e`), brushed slate (`#252830`).
    - **Signal Orange (`#ff5500`)**: Primary hardware accent, active encoders, hot signal indicators.
    - **Phosphor Mint (`#00f0a0`) & OLED Cyan (`#22d3ee`)**: Live audio waveforms, in-tune lock states, open gate LEDs.
    - **Bone / Tactile Off-White (`#eceae4`)**: Mechanical chiclet keycaps, high-contrast active toggles.
    - **Deep OLED Black (`#060709`)**: Recessed glass screens, oscilloscopes, and segmented LED meter wells.
3.  **Physical Controls & Micro-Interactions:**
    - Prefer **machined rotary encoders** (knurled bezels, discrete radial LED rings, cast shadows, vertical drag + scroll + double-click reset), **mechanical chiclet keycaps** (sculpted bevels with physical press travel), and **recessed glowing LEDs** with soft light diffusion.
    - Typography pairs crisp condensed industrial display type (`Barlow Condensed`) for headings/readouts with monospace (`JetBrains Mono` / tabular-nums) for live telemetry and `Inter` for clean secondary labels.
4.  **Dynamic, Audio-Reactive Motion Design:**
    - Interfaces must feel **alive**: real-time 60fps OLED oscilloscopes, peak-hold segmented LED ladders, animated signal-flow pulses along patch cables scaled to live RMS, and spring-eased state transitions (`cubic-bezier(0.22, 1, 0.36, 1)`).
    - Always respect `prefers-reduced-motion` while keeping audio feedback crisp and responsive.

