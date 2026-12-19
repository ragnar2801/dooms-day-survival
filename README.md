# Doomsday Survival

A 3rd-person multi-floor post-apocalyptic urban siege, 3D-printer engineering, and zombie defense game built with Three.js, TypeScript, and Vite.

## Features

- **Multi-Floor Urban Stronghold**: Defend a 3-story ruined workshop (Lobby, Workshop with central murder-hole, and Rooftop helipad/watch deck) linked by a rapid electric winch.
- **3D Printer Engineering**: Fabricate barricades, powered saw traps, and automated defense turrets, upgrade weapons across 3 tiers, recharge base batteries/pillars, and recruit allied defenders.
- **360° Siege Waves**: Survive 10 escalating waves of shamblers, climbers, leapers, and juggernauts across alternating prep and siege phases.
- **Tactical Aiming & Designator**: Third-person shooter combat with bullpup rifle, saw launcher, and shotgun, plus ADS cyan laser target designation for turret priority fire.

## Controls

| Key | Action |
|-----|--------|
| `WASD` | Move |
| `Shift` | Sprint |
| `Space` | Jump |
| Mouse | Aim (pointer lock or click-drag fallback) |
| Left-Click | Fire weapon / Deploy selected defense kit |
| Right-Click | ADS + Cyan Laser Target Designator |
| `R` | Reload |
| `1`–`6` | Select hotbar slot |
| `F` / `B` | Open / close 3D Printer menu |
| `E` | Interact (printer, scavenge crate, winch) |
| `Z` | Cycle winch floor |
| `G` | Start siege wave early |
| `T` | Cycle NPC floor assignment |
| `M` | Toggle audio mute |

## Development

```bash
npm install
npm run dev
npm run build
npm run preview
```

## Deployment

Configured for Cloudflare Workers static assets via `wrangler.jsonc` and `worker/index.ts`.
