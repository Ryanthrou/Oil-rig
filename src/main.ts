import './styles.css';
import * as THREE from 'three';
import { Game } from './world/Game';

const canvas = document.getElementById('gl') as HTMLCanvasElement | null;

function fatal(message: string) {
  const el = document.getElementById('fatal-msg');
  if (el) el.textContent = message;
  document.getElementById('fatal')?.classList.remove('hidden');
  document.getElementById('loading')?.classList.add('hidden');
}

if (!canvas) {
  fatal('Canvas element missing.');
} else {
  try {
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) throw new Error('WebGL 2 is required. Please use a current Chrome, Edge, Firefox or Safari.');
  } catch (err) {
    fatal((err as Error).message);
  }
  const game = new Game(canvas);
  (window as unknown as { game: Game }).game = game;
  (window as unknown as { THREE: typeof THREE }).THREE = THREE;
  game
    .boot()
    .then(() => game.start())
    .catch((err: Error) => {
      console.error(err);
      fatal(err?.message ?? String(err));
    });
}
