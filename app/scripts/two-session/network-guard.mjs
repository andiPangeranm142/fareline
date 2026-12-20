// A hard network guard for the offline phases of the two-session proof.
//
// While installed, any attempt to open a TCP connection (which covers
// http, https, axios and the Stellar SDK RPC client) or to call the global
// fetch throws immediately and is counted. Code that runs cleanly under
// this guard therefore made no network call at all, to the chain or
// anywhere else. The guard is removed before the online phases resume.
import net from 'node:net';

export function installNetworkGuard(phaseLabel) {
  const attempts = [];
  const originalFetch = globalThis.fetch;
  const originalConnect = net.Socket.prototype.connect;

  globalThis.fetch = (...args) => {
    attempts.push(`fetch ${String(args[0]).slice(0, 80)}`);
    throw new Error(`Network guard (${phaseLabel}): fetch is blocked in this phase.`);
  };
  net.Socket.prototype.connect = function (...args) {
    attempts.push('tcp connect');
    throw new Error(`Network guard (${phaseLabel}): TCP connect is blocked in this phase.`);
  };

  return {
    attempts,
    restore() {
      globalThis.fetch = originalFetch;
      net.Socket.prototype.connect = originalConnect;
    }
  };
}
