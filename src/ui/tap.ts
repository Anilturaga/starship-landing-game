/**
 * Props for a button that works under a second finger. Phones send no click for a tap while another finger is down
 * (on the stick, say), so a touch acts when the finger lifts over the button, and the click the browser would send
 * after it is cancelled (it would land on whatever the tap brought up in the same place). Mouse and keyboard use the
 * click as usual.
 */
export function tap(fn: () => void) {
  return {
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') return;
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      fn();
    },
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => { if (e.cancelable) e.preventDefault(); },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      // a click a touch brought about (pointerType 'touch' or 'pen') was handled on pointerup
      const t = (e.nativeEvent as PointerEvent).pointerType;
      if (t === 'touch' || t === 'pen') return;
      fn();
    },
  };
}
