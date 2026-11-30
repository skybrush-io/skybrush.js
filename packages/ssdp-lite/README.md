# @skybrush/ssdp-lite

SSDP (Simple Service Discovery Protocol) client and server library for
Skybrush, written in TypeScript.

This package is a TypeScript port of
[node-ssdp-lite](https://github.com/sweetpi/node-ssdp-lite), which is itself a
fork of [node-ssdp](https://github.com/diversario/node-ssdp) with the logging
dependency removed.

## Status

Initial TypeScript port of `node-ssdp-lite@0.2.0` is complete. The public
API (`new SSDP(opts)`, `addUSN()`, `search()`, `server()`, `stop()`,
`advertise()`, `getSSDPHeader()` and the `advertise-alive`, `advertise-bye`
and `response` events) matches the original, with the additions listed
below.

Differences from the original:

- The old `prototype`-based class is a proper ES2015+ TypeScript class;
  it can no longer be called without `new`.
- `logger.js` (which depended on bunyan) was not ported. Pass any
  bunyan-compatible logger via `SsdpOptions.logger`; the default is a
  no-op logger, as in the original `index.js`.
- NOTIFY messages without an `NTS` header are treated as unhandled
  instead of crashing with a `TypeError`.
- The multicast group is joined on every IPv4 interface, including the
  loopback interface, instead of the default interface only. The
  memberships are refreshed before every advertisement, which picks up
  interfaces that come up after startup. A failed join is logged instead
  of crashing the process.
- The socket is created with `reuseAddr: true` by default (option
  `reuseAddr`). Other SSDP software often holds port 1900 already.
- `server()` returns a promise that resolves when the socket is bound and
  rejects when it cannot be bound.
- `stop()` clears the advertisement timers, removes the process exit
  handler, and does nothing when called again.
- The `location` option sets the LOCATION header directly. Without it,
  IPv6 hosts are put in square brackets, and an unresolvable hostname
  falls back to `127.0.0.1`.

## Stealth mode

With `mode: 'stealth'`, an instance only deals with the local machine:

- It ignores every message from other machines. "Local" means a loopback
  address or the address of one of the network interfaces of this machine.
  A search from a local client that leaves through a network interface
  carries the address of that interface, not 127.0.0.1.
- It answers searches from the local machine only.
- It sends its advertisements over the loopback interface only.
- It always binds to all interfaces and joins the multicast group on every
  interface. A local client's multicast search only reaches sockets that
  joined the group on the interface the client sent it from.
- It also answers searches sent as unicast to `127.0.0.1:1900`, which is
  what a local client can still do when the machine is offline.

```ts
import { SSDP } from '@skybrush/ssdp-lite';

const ssdp = new SSDP({
  mode: 'stealth',
  location: 'http://127.0.0.1:8080',
});
ssdp.addUSN('urn:example-com:service:example:1');
await ssdp.server();
```

## Usage

See `test/ssdp.test.ts` and the examples in the upstream repository for
usage patterns.

## License

MIT
