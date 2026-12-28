// Leaflet 1.9.4 Map.remove() calls _stop() and then deletes _mapPane. Anything
// that starts a pan during the rest of remove() (an 'unload' listener, a layer's
// remove(), a popup closing) leaves a PosAnimation running; its rAF-driven
// 'end' then calls Map._onPanTransitionEnd -> DomUtil.removeClass(undefined),
// throwing "Cannot read properties of undefined (reading 'classList')" as an
// unhandled error AFTER the test file has finished (flake-registry 2026-11-20,
// 2026-11-23). Production never trips it (a real tab rarely removes a map
// mid-animation and the throw is silent); jsdom's rAF timers outlive the file.
// Fix: after the real remove(), drop the animation's listeners and finish it,
// so nothing is left to fire against the deleted pane. Errors are not swallowed.
import L from "leaflet";

type PosAnim = { _inProgress?: boolean; off: () => void; stop: () => void };
type MapInternals = { _panAnim?: PosAnim; _stop: () => void };

const proto = L.Map.prototype as unknown as { remove: () => unknown };
const originalRemove = proto.remove;

if (!(originalRemove as { __teardownSafe?: boolean }).__teardownSafe) {
  const safeRemove = function (this: MapInternals) {
    const result = originalRemove.call(this);
    const anim = this._panAnim;
    if (anim?._inProgress) {
      anim.off();
      anim.stop();
    }
    this._stop(); // cancels a flyTo rAF started during remove()
    return result;
  };
  (safeRemove as { __teardownSafe?: boolean }).__teardownSafe = true;
  proto.remove = safeRemove;
}
