import { Object3D } from 'three';
import './style.css';
import { App } from './app/App';
import { createPlatform } from './io/platform/select';

// Z is up everywhere. This must run before any object is created.
Object3D.DEFAULT_UP.set(0, 0, 1);

const root = document.getElementById('app');
if (!root) throw new Error('#app element not found');
// The web platform in a browser, the desktop one inside Electron.
const app = new App(root, await createPlatform());

// `?bench=100000` (or `?bench=100000,500000`) runs the in-browser benchmark. It is a separate chunk,
// loaded only then.
const bench = new URLSearchParams(location.search).get('bench');
if (bench !== null) void import('./app/Benchmark').then((m) => m.runBenchmark(app.benchmarkHost(), bench));
