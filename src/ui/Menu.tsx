import { MODES, type ModeId } from '../sim/modes';
import { ArrowCounterClockwise, Crosshair, GraduationCap, House, Play, SteeringWheel, type Icon } from '@phosphor-icons/react';
import { useGame } from '../state/store';
import { tap } from './tap';

const ICONS: Record<ModeId, Icon> = { cadet: GraduationCap, pilot: SteeringWheel, expert: Crosshair };

/** The main menu: pick a mode to fly. Over a flight, the pause menu instead. */
export function Menu() {
  const paused = useGame((s) => s.screen === 'paused');
  return paused ? <PauseMenu /> : <MainMenu />;
}

function MainMenu() {
  const modeId = useGame((s) => s.modeId);
  const start = useGame((s) => s.start);
  return (
    <div className="card" role="dialog" aria-labelledby="menu-title">
      <h1 id="menu-title">Starship Landing</h1>
      <div className="modes">
        {(Object.keys(MODES) as ModeId[]).map((id) => {
          const I = ICONS[id];
          return (
            <button key={id} className="mode" aria-pressed={id === modeId} {...tap(() => start(id))}>
              <b><I size={18} weight="bold" /> {MODES[id].name}</b>
              <span>{MODES[id].desc}</span>
            </button>
          );
        })}
      </div>
      <p className="credit">Ground imagery and elevation: USGS The National Map (public domain).</p>
    </div>
  );
}

function PauseMenu() {
  const mode = useGame((s) => MODES[s.modeId].name);
  const { resume, start, openMenu } = useGame.getState();
  return (
    <div className="card pause" role="dialog" aria-labelledby="menu-title">
      <h1 id="menu-title">Paused</h1>
      <p>{mode}</p>
      <div className="stack">
        <button className="go" autoFocus {...tap(resume)}><Play weight="bold" /> Resume</button>
        <button className="go alt" {...tap(() => start())}><ArrowCounterClockwise weight="bold" /> Restart</button>
        <button className="go alt" {...tap(openMenu)}><House weight="bold" /> Main menu</button>
      </div>
    </div>
  );
}
