/**
 * SSDP client and server library.
 *
 * TypeScript port of `node-ssdp-lite` (itself a fork of `node-ssdp` with the
 * logging dependency removed). The old `prototype`-based "class" is now a
 * proper ES2015+ class. On top of the original behaviour, the port adds a
 * stealth mode for discovery that is restricted to the local machine, an
 * explicit `location` option, and safer startup and shutdown.
 *
 * @see https://github.com/sweetpi/node-ssdp-lite
 */

import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { lookup } from 'node:dns';
import { EventEmitter } from 'node:events';
import { type AddressInfo } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';

const HTTP_HEADER = /HTTP\/\d{1}\.\d{1} \d+ .*/;
const SSDP_HEADER = /^([^:]+):\s*(.*)$/;

const LOOPBACK_ADDRESS = '127.0.0.1';

/**
 * Logger interface compatible with the subset of the bunyan API that the
 * original package used. The default is a no-op logger; pass your own via
 * `SsdpOptions.logger` if you want logging.
 */
export interface Logger {
  trace(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/**
 * Operating mode of an SSDP instance.
 *
 * - `normal`: the instance talks to the whole network, like the original
 *   package.
 * - `stealth`: the instance only deals with the local machine. It ignores
 *   every message that comes from another machine, answers searches only
 *   from the local machine, and sends its advertisements over the loopback
 *   interface only. It still joins the multicast group on every interface:
 *   a search from a local client arrives through the interface the client
 *   sent it from, which is usually not the loopback interface. The instance
 *   also accepts searches sent as unicast to 127.0.0.1, which is what a
 *   local client can still do when the machine is offline.
 */
export type SsdpMode = 'normal' | 'stealth';

export interface SsdpOptions {
  /** SSDP signature. Defaults to a generated signature. */
  ssdpSig?: string;

  /** SSDP multicast group. Defaults to `239.255.255.250`. */
  ssdpIp?: string;

  /** SSDP port. Defaults to `1900`. */
  ssdpPort?: string | number;

  /** Multicast TTL. Defaults to `1`. */
  ssdpTtl?: number;

  /**
   * Path to SSDP description file. Defaults to `upnp/desc.html`. Ignored
   * when `location` is set.
   */
  description?: string;

  /**
   * Full URL to send in the LOCATION header of advertisements and search
   * responses. When omitted, the URL is built from the address passed to
   * `server()` (or the address of the local hostname), the HTTP port and
   * `description`.
   */
  location?: string;

  /** Operating mode; see `SsdpMode`. Defaults to `normal`. */
  mode?: SsdpMode;

  /**
   * Whether to allow other sockets to bind to the same SSDP port. Defaults
   * to `true`. Other SSDP software (for instance the SSDP Discovery service
   * of Windows) often holds the port already.
   */
  reuseAddr?: boolean;

  /** SSDP Unique Device Name. */
  udn?: string;

  /** Packet TTL (cache timeout in seconds). Defaults to `1800`. */
  ttl?: number;

  /** Custom logger. Defaults to a no-op logger. */
  logger?: Logger;
}

/** Headers of an SSDP message, keyed by uppercase header name. */
export type SsdpHeaders = Record<string, string>;

/** Event map of the `SSDP` class. */
export interface SsdpEvents {
  'advertise-alive': (headers: SsdpHeaders) => void;
  'advertise-bye': (headers: SsdpHeaders) => void;
  response: (message: string, remoteInfo: RemoteInfo) => void;
}

// These mirror the values in package.json; they are hardcoded here because
// importing package.json at runtime would not work reliably in every
// environment (bundlers, test runners) that this library may be used in.
// Keep them in sync with package.json when bumping the version.
const MODULE_NAME = '@skybrush/ssdp-lite';
const MODULE_VERSION = '1.0.0';

const nop = (): void => {};

function createNopLogger(): Logger {
  return { trace: nop, debug: nop, info: nop, warn: nop, error: nop };
}

function getSsdpSignature(): string {
  const nodeVersion = process.version.slice(1);
  return `node.js/${nodeVersion} UPnP/1.1 ${MODULE_NAME}/${MODULE_VERSION}`;
}

/**
 * Returns the IPv4 addresses of all network interfaces of this machine,
 * including the loopback interface.
 */
function getLocalIPv4Addresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((infos) => infos ?? [])
    .filter((info) => info.family === 'IPv4')
    .map((info) => info.address);
}

/**
 * Returns whether the given address belongs to this machine: a loopback
 * address or the address of one of the network interfaces.
 *
 * A search from a local client that went out through a network interface
 * carries the address of that interface, not 127.0.0.1.
 */
export function isLocalAddress(address: string): boolean {
  const normalized = address.startsWith('::ffff:') ? address.slice(7) : address;

  if (normalized.startsWith('127.') || normalized === '::1') {
    return true;
  }

  return Object.values(networkInterfaces())
    .flatMap((infos) => infos ?? [])
    .some((info) => info.address === normalized);
}

/**
 * Formats a host for use in a URL; IPv6 addresses need square brackets.
 */
function formatUrlHost(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

/**
 * SSDP client and server.
 *
 * The same instance can act as a client (via `search()`) or as a server
 * (via `server()`), just like in the original `node-ssdp-lite` package.
 */
export class SSDP extends EventEmitter {
  /** UDP socket used for all SSDP communication. */
  readonly sock: Socket;

  /**
   * Stores whether we have already logged a response from a given address;
   * used only to avoid duplicate log entries, responses are always emitted.
   */
  responses: Record<string, boolean> = {};

  private readonly _logger: Logger;
  private readonly _mode: SsdpMode;

  // Assigned in _init(), which is called from the constructor.
  private _ssdpSig!: string;
  private _ssdpIp!: string;
  private _ssdpPort!: string | number;
  private _ssdpTtl!: number;

  private _ipPort!: string;

  private _ttl!: number;

  private _description!: string;
  private _location: string | undefined;

  private _usns: Record<string, string> = {};
  private _udn!: string;

  /** Host and port of the HTTP description server; set by `server()`. */
  private _httphost: string | undefined;

  /** Interface addresses on which we have joined the multicast group. */
  private readonly _memberships: Set<string> = new Set();

  /** Whether we have already warned that no multicast group could be joined. */
  private _warnedAboutMemberships = false;

  /** Timers of the advertisement schedule; cleared by `stop()`. */
  private readonly _timers: Set<ReturnType<typeof setTimeout>> = new Set();
  private _adInterval: ReturnType<typeof setInterval> | undefined;

  private _bound = false;
  private _closed = false;

  private readonly _onProcessExit = (): void => {
    this.stop();
  };

  constructor(opts: SsdpOptions = {}) {
    super();

    this._logger = opts.logger ?? createNopLogger();
    this._mode = opts.mode ?? 'normal';

    this.sock = createSocket({
      type: 'udp4',
      reuseAddr: opts.reuseAddr ?? true,
    });

    this._init(opts);
    this._start();

    process.on('exit', this._onProcessExit);
  }

  /** The operating mode of this instance. */
  get mode(): SsdpMode {
    return this._mode;
  }

  /**
   * Initializes instance properties.
   */
  private _init(opts: SsdpOptions): void {
    this._ssdpSig = opts.ssdpSig ?? getSsdpSignature();

    this._ssdpIp = opts.ssdpIp ?? '239.255.255.250';
    this._ssdpPort = opts.ssdpPort ?? 1900;
    this._ssdpTtl = opts.ssdpTtl ?? 1;

    this._ipPort = `${this._ssdpIp}:${this._ssdpPort}`;

    this._ttl = opts.ttl ?? 1800;

    this._description = opts.description ?? 'upnp/desc.html';
    this._location = opts.location;

    this._usns = {};
    this._udn = opts.udn ?? 'uuid:f40c2981-7329-40b7-8b04-27f187aecfb5';
  }

  /**
   * Binds event listeners to the UDP socket.
   */
  private _start(): void {
    // Configure socket for either client or server.
    this.responses = {};

    this.sock.on('error', (err) => {
      this._logger.error(err, 'Socket error');
    });

    this.sock.on('message', (msg, rinfo) => {
      if (this._mode === 'stealth' && !isLocalAddress(rinfo.address)) {
        this._logger.trace(
          { address: rinfo.address },
          'Ignoring message from another machine'
        );
        return;
      }

      this._parseMessage(msg, rinfo);
    });

    this.sock.on('listening', () => {
      this._bound = true;

      const addr = this.sock.address() as AddressInfo;
      this._logger.info(
        `SSDP listening on http://${addr.address}:${addr.port}`
      );

      try {
        this.sock.setMulticastTTL(this._ssdpTtl);
      } catch (err) {
        this._logger.warn(err, 'Cannot set multicast TTL');
      }

      if (this._mode === 'stealth') {
        // Keep advertisements on this machine
        try {
          this.sock.setMulticastInterface(LOOPBACK_ADDRESS);
        } catch (err) {
          this._logger.warn(err, 'Cannot send multicast through loopback');
        }
      }

      this._updateMemberships();
    });
  }

  /**
   * Joins the multicast group on every IPv4 interface that we have not
   * joined it on yet, and leaves it on interfaces that have disappeared.
   *
   * Called when the socket starts listening and again before every
   * advertisement. A machine that starts offline joins on the loopback
   * interface only, and joins on the network interfaces later when they
   * come up.
   */
  private _updateMemberships(): void {
    if (!this._bound || this._closed) return;

    const current = new Set(getLocalIPv4Addresses());

    for (const address of current) {
      if (this._memberships.has(address)) continue;

      try {
        this.sock.addMembership(this._ssdpIp, address);
        this._memberships.add(address);
        this._logger.debug(`Joined ${this._ssdpIp} on ${address}`);
      } catch (err) {
        this._logger.debug(err, `Cannot join ${this._ssdpIp} on ${address}`);
      }
    }

    for (const address of this._memberships) {
      if (current.has(address)) continue;

      try {
        this.sock.dropMembership(this._ssdpIp, address);
      } catch {
        // The interface is gone; the membership went with it
      }

      this._memberships.delete(address);
    }

    if (this._memberships.size === 0 && !this._warnedAboutMemberships) {
      this._warnedAboutMemberships = true;
      this._logger.warn(
        `Cannot join ${this._ssdpIp} on any interface; only unicast searches will be answered`
      );
    }
  }

  /**
   * Routes a network message to the appropriate handler.
   */
  private _parseMessage(msg: Buffer, rinfo: RemoteInfo): void {
    const message = msg.toString();

    this._logger.trace({ message: `\n${message}` }, 'Multicast message');

    const type = message.split('\r\n').shift() ?? '';

    // HTTP/#.# ### Response
    if (HTTP_HEADER.test(type)) {
      this._parseResponse(message, rinfo);
    } else {
      this._parseCommand(message, rinfo);
    }
  }

  /**
   * Parses an SSDP command such as `NOTIFY * HTTP/1.1` or
   * `M-SEARCH * HTTP/1.1`.
   */
  private _parseCommand(msg: string, rinfo: RemoteInfo): void {
    const lines = msg.split('\r\n');
    const type = (lines.shift() ?? '').split(' '); // command, such as "NOTIFY * HTTP/1.1"
    const method = type[0];

    const headers: SsdpHeaders = {};

    for (const line of lines) {
      if (line.length > 0) {
        const pairs = line.match(SSDP_HEADER);
        if (pairs) {
          // e.g. {'HOST': 239.255.255.250:1900}
          headers[pairs[1].toUpperCase()] = pairs[2];
        }
      }
    }

    switch (method) {
      case 'NOTIFY':
        this._notify(headers, msg, rinfo);
        break;

      case 'M-SEARCH':
        this._msearch(headers, msg, rinfo);
        break;

      default:
        this._logger.warn(
          { message: `\n${msg}`, rinfo },
          'Unhandled NOTIFY event'
        );
    }
  }

  /**
   * Handles the NOTIFY command.
   */
  private _notify(headers: SsdpHeaders, msg: string, rinfo: RemoteInfo): void {
    if (!headers.NTS) {
      this._logger.trace(headers, 'Missing NTS header');
    }

    // The original package crashed with a TypeError on messages without an
    // NTS header; we treat them as unhandled instead.
    switch ((headers.NTS ?? '').toLowerCase()) {
      // Device coming to life.
      case 'ssdp:alive':
        this.emit('advertise-alive', headers);
        break;

      // Device shutting down.
      case 'ssdp:byebye':
        this.emit('advertise-bye', headers);
        break;

      default:
        this._logger.trace(
          { message: `\n${msg}`, rinfo },
          'Unhandled NOTIFY event'
        );
    }
  }

  /**
   * Handles the M-SEARCH command.
   */
  private _msearch(headers: SsdpHeaders, msg: string, rinfo: RemoteInfo): void {
    this._logger.trace(
      { ST: headers.ST, address: rinfo.address, port: rinfo.port },
      'SSDP M-SEARCH event'
    );

    if (!headers.MAN || !headers.MX || !headers.ST) return;

    this._inMSearch(headers.ST, rinfo);
  }

  /**
   * Parses an SSDP response message.
   */
  private _parseResponse(msg: string, rinfo: RemoteInfo): void {
    if (!this.responses[rinfo.address]) {
      this.responses[rinfo.address] = true;
      this._logger.info({ message: `\n${msg}` }, 'SSDP response');
    }

    this.emit('response', msg, rinfo);
  }

  private _inMSearch(st: string, rinfo: RemoteInfo): void {
    const peer = rinfo.address;
    const port = rinfo.port;

    let target = st;
    if (st[0] === '"' && st[st.length - 1] === '"') {
      target = st.slice(1, -1); // unwrap quoted string
    }

    for (const usn of Object.keys(this._usns)) {
      const udn = this._usns[usn];

      if (target === 'ssdp:all' || usn === target) {
        const pkt = this.getSSDPHeader(
          '200 OK',
          {
            ST: usn,
            USN: udn,
            LOCATION: this._getLocation(),
            'CACHE-CONTROL': `max-age=${this._ttl}`,
            DATE: new Date().toUTCString(),
            SERVER: this._ssdpSig,
            EXT: '',
          },
          true
        );

        this._logger.trace({ peer, port }, 'Sending a 200 OK for an M-SEARCH');

        this._send(Buffer.from(pkt), port, peer, () => {
          this._logger.trace({ message: pkt }, 'Sent M-SEARCH response');
        });
      }
    }
  }

  /**
   * Returns the value of the LOCATION header.
   */
  private _getLocation(): string {
    return this._location ?? `${this._httphost}/${this._description}`;
  }

  /**
   * Sends a datagram unless the socket is closed. Send errors are logged;
   * they must not crash the host process.
   */
  private _send(
    message: Buffer,
    port: number,
    address: string,
    onSent?: () => void
  ): void {
    if (this._closed) return;

    try {
      this.sock.send(message, 0, message.length, port, address, (err) => {
        if (err) {
          this._logger.debug(err, `Cannot send to ${address}:${port}`);
        } else {
          onSent?.();
        }
      });
    } catch (err) {
      this._logger.debug(err, `Cannot send to ${address}:${port}`);
    }
  }

  /**
   * Registers a USN (Unique Service Name) for the device that this instance
   * advertises when acting as a server.
   */
  addUSN(device: string): void {
    this._usns[device] = `${this._udn}::${device}`;
  }

  /**
   * Sends an M-SEARCH request on the multicast group. Responses are emitted
   * as `response` events.
   *
   * @param st Search target, e.g. `ssdp:all`
   */
  search(st: string): void {
    // The original package fired the request from the callback of a DNS
    // lookup of the local hostname, effectively delaying the send until the
    // lookup completes (successfully or not). We keep that behaviour.
    lookup(hostname(), () => {
      const pkt = this.getSSDPHeader('M-SEARCH', {
        HOST: this._ipPort,
        ST: st,
        MAN: '"ssdp:discover"',
        MX: 3,
      });

      this._logger.trace('Sending an M-SEARCH request');

      this._send(Buffer.from(pkt), Number(this._ssdpPort), this._ssdpIp, () => {
        this._logger.trace({ message: pkt }, 'Sent M-SEARCH request');
      });
    });
  }

  /**
   * Binds the UDP socket to an interface/port and starts advertising.
   *
   * In stealth mode the socket is always bound to all interfaces, whatever
   * `ip` is. A socket bound to 127.0.0.1 would not receive searches that
   * local clients multicast through a network interface.
   *
   * @param ip Interface to bind to; `0.0.0.0` or omitted means all
   *        interfaces. Unless the `location` option is set, this address is
   *        also used in the LOCATION header; with all interfaces, the
   *        address of the local hostname is used (127.0.0.1 in stealth
   *        mode).
   * @param portno Port of the HTTP server that serves the description file.
   *        Defaults to `10293`. Ignored when the `location` option is set.
   * @returns A promise that resolves when the socket is bound and rejects
   *          when it cannot be bound
   */
  async server(ip?: string, portno?: string | number): Promise<void> {
    if (this._closed) {
      throw new Error('SSDP instance has been stopped');
    }

    const port = portno ?? '10293';
    const bindAddress = this._mode === 'stealth' ? undefined : ip;

    this._usns[this._udn] = this._udn;

    if (this._location === undefined) {
      this._httphost = `http://${formatUrlHost(await this._resolveHost(ip))}:${port}`;
    }

    this._logger.trace(
      `Will try to bind to ${bindAddress ?? '0.0.0.0'}:${this._ssdpPort}`
    );

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        reject(err);
      };

      this.sock.once('error', onError);
      this.sock.bind(Number(this._ssdpPort), bindAddress, () => {
        this.sock.off('error', onError);
        resolve();
      });
    });

    this._logger.info(
      `UDP socket bound to ${bindAddress ?? '0.0.0.0'}:${this._ssdpPort}`
    );

    this.advertise(false);
    this._schedule(() => {
      this.advertise(false);
    }, 1000);

    // Wake up.
    this._schedule(() => {
      this.advertise();
    }, 2000);
    this._schedule(() => {
      this.advertise();
    }, 3000);

    // Ad loop.
    this._adInterval = setInterval(() => {
      this._updateMemberships();
      this.advertise();
    }, 10000);
  }

  /**
   * Resolves the host to use in the LOCATION header when the `location`
   * option is not set.
   */
  private async _resolveHost(ip: string | undefined): Promise<string> {
    if (this._mode === 'stealth') {
      return LOOPBACK_ADDRESS;
    }

    if (ip && ip !== '0.0.0.0') {
      return ip;
    }

    return new Promise((resolve) => {
      lookup(hostname(), { family: 4 }, (err, address) => {
        resolve(err || !address ? LOOPBACK_ADDRESS : address);
      });
    });
  }

  private _schedule(callback: () => void, delay: number): void {
    const timer = setTimeout(() => {
      this._timers.delete(timer);
      callback();
    }, delay);
    this._timers.add(timer);
  }

  /**
   * Advertises shutdown and closes the UDP socket. Calling it again has no
   * effect.
   */
  stop(): void {
    if (this._closed) return;

    process.off('exit', this._onProcessExit);

    for (const timer of this._timers) {
      clearTimeout(timer);
    }
    this._timers.clear();

    if (this._adInterval !== undefined) {
      clearInterval(this._adInterval);
      this._adInterval = undefined;
    }

    if (this._bound) {
      this.advertise(false);
      this.advertise(false);
    }

    this._closed = true;

    try {
      this.sock.close();
    } catch {
      // The socket was never bound or is already closed
    }
  }

  /**
   * Advertises (or withdraws) all registered USNs on the multicast group.
   *
   * @param alive Whether the device is alive; defaults to `true`
   */
  advertise(alive?: boolean): void {
    if (this._closed) return;

    const isAlive = alive ?? true;

    for (const usn of Object.keys(this._usns)) {
      const udn = this._usns[usn];

      const heads: Record<string, string | number> = {
        HOST: this._ipPort,
        NT: usn,
        NTS: isAlive ? 'ssdp:alive' : 'ssdp:byebye',
        USN: udn,
      };

      if (isAlive) {
        heads.LOCATION = this._getLocation();
        heads['CACHE-CONTROL'] = 'max-age=1800';
        heads.SERVER = this._ssdpSig;
      }

      this._logger.trace('Sending an advertisement event');

      const out = Buffer.from(this.getSSDPHeader('NOTIFY', heads));

      this._send(out, Number(this._ssdpPort), this._ssdpIp, () => {
        this._logger.trace(
          { message: out.toString() },
          'Outgoing server message'
        );
      });
    }
  }

  /**
   * Constructs an SSDP message from the given header lines.
   *
   * @param head Message type, e.g. `NOTIFY` or `M-SEARCH`
   * @param vars Header names and values
   * @param res Whether to format the result as a response
   *        (`HTTP/1.1 <head>`) instead of a command (`<head> * HTTP/1.1`)
   */
  getSSDPHeader(
    head: string,
    vars: Record<string, string | number>,
    res?: boolean
  ): string {
    const asResponse = res ?? false;

    let ret = asResponse ? `HTTP/1.1 ${head}\r\n` : `${head} * HTTP/1.1\r\n`;

    for (const n of Object.keys(vars)) {
      ret += `${n}: ${vars[n]}\r\n`;
    }

    return ret + '\r\n';
  }

  // Typed event listener registration, mirroring the EventEmitter API but
  // restricted to the events emitted by this class.

  override on<K extends keyof SsdpEvents>(
    event: K,
    listener: SsdpEvents[K]
  ): this;
  override on(
    event: string | symbol,
    listener: (...args: unknown[]) => void
  ): this;
  override on(
    event: string | symbol,
    listener: (...args: unknown[]) => void
  ): this {
    return super.on(event, listener as (...args: unknown[]) => void);
  }
}

export default SSDP;
