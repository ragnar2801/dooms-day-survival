import './styles/main.css';
import { GameEngine } from './game/GameEngine';

const canvas = document.getElementById('game-canvas');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Fatal: #game-canvas element not found');
}

const engine = new GameEngine(canvas);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose();
  });
}
