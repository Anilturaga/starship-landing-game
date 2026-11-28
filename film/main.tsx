import { initPhysics } from '../src/sim/world';

// the store makes a Simulation as it loads, so Rapier must be ready first
await initPhysics();
await import('./page');
