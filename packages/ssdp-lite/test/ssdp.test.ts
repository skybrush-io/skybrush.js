import { EventEmitter } from 'node:events';
import os from 'node:os';
import SSDP, { isLocalAddress, type SsdpOptions } from '../dist/index.js';

const NOTIFY_ALIVE = [
  'NOTIFY * HTTP/1.1',
  'HOST: 239.255.255.250:1900',
  'NT: urn:test:device',
  'NTS: ssdp:alive',
  'USN: uuid:f40c2981-7329-40b7-8b04-27f187aecfb5::urn:test:device',
  '',
  '',
].join('\r\n');

const NOTIFY_BYEBYE = [
  'NOTIFY * HTTP/1.1',
  'NTS: ssdp:byebye',
  'USN: uuid:f40c2981-7329-40b7-8b04-27f187aecfb5',
  '',
  '',
].join('\r\n');

const RESPONSE = [
  'HTTP/1.1 200 OK',
  'CACHE-CONTROL: max-age=1800',
  'ST: urn:test:device',
  'USN: uuid:f40c2981-7329-40b7-8b04-27f187aecfb5',
  '',
  '',
].join('\r\n');

const rinfo = {
  address: '192.168.1.10',
  port: 12345,
  family: 'IPv4',
  size: 100,
};

const instances: SSDP[] = [];

function createInstance(options?: SsdpOptions): SSDP {
  const instance = new SSDP(options);
  instances.push(instance);
  return instance;
}

afterEach(() => {
  for (const instance of instances.splice(0)) {
    instance.stop();
  }

  jest.restoreAllMocks();
});

describe('SSDP', () => {
  test('is an EventEmitter', () => {
    expect(createInstance()).toBeInstanceOf(EventEmitter);
  });

  test('getSSDPHeader() formats commands', () => {
    const ssdp = createInstance();

    const result = ssdp.getSSDPHeader('M-SEARCH', {
      HOST: '239.255.255.250:1900',
      ST: 'ssdp:all',
      MAN: '"ssdp:discover"',
      MX: 3,
    });

    expect(result).toBe(
      'M-SEARCH * HTTP/1.1\r\n' +
        'HOST: 239.255.255.250:1900\r\n' +
        'ST: ssdp:all\r\n' +
        'MAN: "ssdp:discover"\r\n' +
        'MX: 3\r\n' +
        '\r\n'
    );
  });

  test('getSSDPHeader() formats responses', () => {
    const ssdp = createInstance();

    const result = ssdp.getSSDPHeader('200 OK', { ST: 'x', EXT: '' }, true);

    expect(result).toBe('HTTP/1.1 200 OK\r\nST: x\r\nEXT: \r\n\r\n');
  });

  test('parses NOTIFY ssdp:alive messages', () => {
    const ssdp = createInstance();
    const handler = jest.fn();

    ssdp.on('advertise-alive', handler);
    ssdp.sock.emit('message', Buffer.from(NOTIFY_ALIVE), rinfo);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({
      HOST: '239.255.255.250:1900',
      NT: 'urn:test:device',
      NTS: 'ssdp:alive',
      USN: 'uuid:f40c2981-7329-40b7-8b04-27f187aecfb5::urn:test:device',
    });
  });

  test('parses NOTIFY ssdp:byebye messages', () => {
    const ssdp = createInstance();
    const handler = jest.fn();

    ssdp.on('advertise-bye', handler);
    ssdp.sock.emit('message', Buffer.from(NOTIFY_BYEBYE), rinfo);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({
      NTS: 'ssdp:byebye',
      USN: 'uuid:f40c2981-7329-40b7-8b04-27f187aecfb5',
    });
  });

  test('emits response messages with the sender information', () => {
    const ssdp = createInstance();
    const handler = jest.fn();

    ssdp.on('response', handler);
    ssdp.sock.emit('message', Buffer.from(RESPONSE), rinfo);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(RESPONSE, rinfo);
  });

  test('addUSN() composes the USN from the UDN and answers M-SEARCHes', () => {
    const ssdp = createInstance();
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit(
      'message',
      Buffer.from(
        'M-SEARCH * HTTP/1.1\r\n' +
          'HOST: 239.255.255.250:1900\r\n' +
          'MAN: "ssdp:discover"\r\n' +
          'MX: 3\r\n' +
          'ST: upnp:rootdevice\r\n' +
          '\r\n'
      ),
      rinfo
    );

    expect(send).toHaveBeenCalledTimes(1);
    const [, , , port, address] = send.mock.calls[0];
    const message = getSentMessage(send);
    expect(address).toBe('192.168.1.10');
    expect(port).toBe(12345);
    expect(message).toContain('HTTP/1.1 200 OK\r\n');
    expect(message).toContain(
      'USN: uuid:f40c2981-7329-40b7-8b04-27f187aecfb5::upnp:rootdevice\r\n'
    );
  });
});

const M_SEARCH_ROOT_DEVICE = Buffer.from(
  'M-SEARCH * HTTP/1.1\r\n' +
    'HOST: 239.255.255.250:1900\r\n' +
    'MAN: "ssdp:discover"\r\n' +
    'MX: 3\r\n' +
    'ST: upnp:rootdevice\r\n' +
    '\r\n'
);

// 192.0.2.0/24 is reserved for documentation; no machine running the tests
// has an address from it.
const REMOTE_ADDRESS = '192.0.2.10';
const OWN_LAN_ADDRESS = '198.51.100.7';

function remoteInfo(address: string) {
  return { address, port: 12345, family: 'IPv4' as const, size: 100 };
}

function stubNetworkInterfaces(): void {
  jest.spyOn(os, 'networkInterfaces').mockReturnValue({
    lo0: [
      {
        address: '127.0.0.1',
        netmask: '255.0.0.0',
        family: 'IPv4',
        mac: '00:00:00:00:00:00',
        internal: true,
        cidr: '127.0.0.1/8',
      },
    ],
    en0: [
      {
        address: OWN_LAN_ADDRESS,
        netmask: '255.255.255.0',
        family: 'IPv4',
        mac: '02:00:00:00:00:01',
        internal: false,
        cidr: `${OWN_LAN_ADDRESS}/24`,
      },
    ],
  });
}

function mockSend(ssdp: SSDP) {
  // Socket.send() is overloaded and spyOn() infers the types from one of the
  // overloads only. The mock calls the callback if the last argument is one.
  return jest
    .spyOn(ssdp.sock, 'send')
    .mockImplementation((...args: unknown[]) => {
      const callback = args.at(-1);
      if (typeof callback === 'function') {
        (callback as (error: Error | null, bytes: number) => void)(null, 0);
      }
    });
}

/**
 * Returns the message sent in the given call of a mocked Socket.send().
 */
function getSentMessage(
  send: ReturnType<typeof mockSend>,
  callIndex = 0
): string {
  const [message] = send.mock.calls[callIndex];
  return Buffer.from(message as Uint8Array).toString();
}

describe('isLocalAddress()', () => {
  beforeEach(stubNetworkInterfaces);

  test('accepts loopback addresses', () => {
    expect(isLocalAddress('127.0.0.1')).toBe(true);
    expect(isLocalAddress('127.1.2.3')).toBe(true);
    expect(isLocalAddress('::1')).toBe(true);
    expect(isLocalAddress('::ffff:127.0.0.1')).toBe(true);
  });

  test('accepts the addresses of the network interfaces', () => {
    expect(isLocalAddress(OWN_LAN_ADDRESS)).toBe(true);
  });

  test('rejects other addresses', () => {
    expect(isLocalAddress(REMOTE_ADDRESS)).toBe(false);
  });
});

describe('stealth mode', () => {
  beforeEach(stubNetworkInterfaces);

  test('ignores M-SEARCH requests from other machines', () => {
    const ssdp = createInstance({ mode: 'stealth' });
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit('message', M_SEARCH_ROOT_DEVICE, remoteInfo(REMOTE_ADDRESS));

    expect(send).not.toHaveBeenCalled();
  });

  test('answers M-SEARCH requests from loopback', () => {
    const ssdp = createInstance({ mode: 'stealth' });
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit('message', M_SEARCH_ROOT_DEVICE, remoteInfo('127.0.0.1'));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][4]).toBe('127.0.0.1');
  });

  test('answers M-SEARCH requests from its own network interfaces', () => {
    const ssdp = createInstance({ mode: 'stealth' });
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit(
      'message',
      M_SEARCH_ROOT_DEVICE,
      remoteInfo(OWN_LAN_ADDRESS)
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][4]).toBe(OWN_LAN_ADDRESS);
  });

  test('ignores NOTIFY messages and responses from other machines', () => {
    const ssdp = createInstance({ mode: 'stealth' });
    const alive = jest.fn();
    const response = jest.fn();

    ssdp.on('advertise-alive', alive);
    ssdp.on('response', response);
    ssdp.sock.emit(
      'message',
      Buffer.from(NOTIFY_ALIVE),
      remoteInfo(REMOTE_ADDRESS)
    );
    ssdp.sock.emit(
      'message',
      Buffer.from(RESPONSE),
      remoteInfo(REMOTE_ADDRESS)
    );

    expect(alive).not.toHaveBeenCalled();
    expect(response).not.toHaveBeenCalled();
  });

  test('uses 127.0.0.1 in LOCATION when no location is given', async () => {
    const ssdp = createInstance({ mode: 'stealth', ssdpPort: 0 });
    await ssdp.server(undefined, 8080);
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit('message', M_SEARCH_ROOT_DEVICE, remoteInfo('127.0.0.1'));

    expect(getSentMessage(send)).toContain(
      'LOCATION: http://127.0.0.1:8080/upnp/desc.html\r\n'
    );
  });
});

describe('location option', () => {
  test('is sent as is in M-SEARCH responses', () => {
    const ssdp = createInstance({ location: 'http://127.0.0.1:1234' });
    const send = mockSend(ssdp);

    ssdp.addUSN('upnp:rootdevice');
    ssdp.sock.emit('message', M_SEARCH_ROOT_DEVICE, rinfo);

    expect(getSentMessage(send)).toContain(
      'LOCATION: http://127.0.0.1:1234\r\n'
    );
  });
});

describe('server() and stop()', () => {
  test('stop() can be called more than once', async () => {
    const ssdp = createInstance({ ssdpPort: 0 });
    await ssdp.server('127.0.0.1', 8080);

    expect(() => {
      ssdp.stop();
      ssdp.stop();
    }).not.toThrow();
  });

  test('stop() removes the process exit handler', () => {
    const before = process.listenerCount('exit');
    const ssdp = createInstance();
    expect(process.listenerCount('exit')).toBe(before + 1);

    ssdp.stop();
    expect(process.listenerCount('exit')).toBe(before);
  });

  test('advertise() does nothing after stop()', async () => {
    const ssdp = createInstance({ ssdpPort: 0 });
    await ssdp.server('127.0.0.1', 8080);
    ssdp.stop();

    expect(() => {
      ssdp.advertise();
    }).not.toThrow();
  });

  test('server() rejects when the port cannot be bound', async () => {
    const first = createInstance({ ssdpPort: 0, reuseAddr: false });
    await first.server('127.0.0.1', 8080);
    const { port } = first.sock.address();

    const second = createInstance({ ssdpPort: port, reuseAddr: false });
    await expect(second.server('127.0.0.1', 8080)).rejects.toThrow(
      /EADDRINUSE/
    );
  });

  test('server() rejects after stop()', async () => {
    const ssdp = createInstance();
    ssdp.stop();

    await expect(ssdp.server()).rejects.toThrow(/stopped/);
  });
});
